#!/usr/bin/env python3
# WebDriverAgent for ONE simulator, on a port that belongs to this run. Used by compare-screens.py and ipad-walk.py.
#
# Why: a machine can have more WebDriverAgents at one time (a walk on another simulator, a run of someone else).
# A WebDriverAgent that is started without a port and finds 8100 taken listens on the next free port (seen: 8101),
# and says nothing. A script that then asks "is the agent ready?" on 8100 gets the answer of the OTHER agent, and
# its taps and pictures go to the simulator of that other agent. (Started with a port, WebDriverAgent 16.18.5 ends
# when that port is taken: "Failed to start web server on port ...".) So:
# - before anything else (before the simulator is erased): something answers on the port already -> stop;
# - the agent is started with that port (USE_PORT);
# - the agent is "ready" only when its OWN log tells the port it listens on, that port is the one of this run,
#   its process is alive and it answers; when its process has ended, the wait stops.
#
# The port: $E2E_WDA_PORT (default 8100). Give each run on one machine its own port.
import json, os, re, subprocess, time, urllib.error, urllib.request

LISTENS = re.compile(r"ServerURLHere->\S*:(\d+)<-ServerURLHere")


def port():
    value = os.environ.get("E2E_WDA_PORT", "8100")
    if not value.isdigit() or not 1024 <= int(value) <= 65535:
        raise SystemExit(f"E2E_WDA_PORT is not a port number: {value!r}")
    return value


def url(wda_port):
    return f"http://localhost:{wda_port}"


def answers(wda_port, timeout=3):
    """True when something answers on the port, ready or not."""
    try:
        urllib.request.urlopen(url(wda_port) + "/status", timeout=timeout).read()
        return True
    except urllib.error.HTTPError:
        return True
    except Exception:
        return False


def ready(wda_port, timeout=3):
    try:
        with urllib.request.urlopen(url(wda_port) + "/status", timeout=timeout) as r:
            return bool(json.loads(r.read().decode())["value"].get("ready"))
    except Exception:
        return False


def stop_if_port_taken(wda_port):
    """Call this before the simulator is touched. Nothing is stopped: the other process is not ours."""
    if answers(wda_port):
        raise SystemExit(
            f"port {wda_port} is taken: something answers there already (the WebDriverAgent of another run?). "
            "It is left as it is, and nothing was started or erased. Give this run a free port: E2E_WDA_PORT=<port>"
        )


def listens_on(log_path, start=0):
    """The port the agent says it listens on, from the part of its log after `start`. None: not said yet."""
    try:
        with open(log_path, "r", errors="replace") as f:
            f.seek(start)
            found = LISTENS.findall(f.read())
    except OSError:
        return None
    return found[-1] if found else None


class Agent:
    """One WebDriverAgent process for one simulator."""

    def __init__(self, wda_dir, udid, wda_port, log_path):
        self.wda_dir, self.udid, self.port, self.log_path = wda_dir, udid, str(wda_port), log_path
        self.process = None
        self.log = None
        self.log_start = 0

    def start(self):
        self.log = open(self.log_path, "a")
        self.log.flush()
        # only what this process writes counts: the log can have the lines of an earlier try
        self.log_start = os.path.getsize(self.log_path)
        self.process = subprocess.Popen(
            ["xcodebuild", "test-without-building", "-project", "package/WebDriverAgent.xcodeproj",
             "-scheme", "WebDriverAgentRunner", "-destination", f"id={self.udid}", "-derivedDataPath", "dd-sim",
             f"USE_PORT={self.port}"],
            cwd=self.wda_dir, stdout=self.log, stderr=self.log, env={**os.environ, "USE_PORT": self.port},
        )
        return self

    def wait(self, seconds=180, pause=3):
        """'ready', 'ended' (the process of the agent has ended) or 'timeout'.
        Stops the script when the agent listens on another port than the one of this run."""
        end = time.time() + seconds
        while time.time() < end:
            if self.process.poll() is not None:
                return "ended"
            told = listens_on(self.log_path, self.log_start)
            if told is not None and told != self.port:
                self.stop()
                raise SystemExit(
                    f"the WebDriverAgent of this run listens on port {told}, not on {self.port}: port {self.port} was "
                    "taken by another process. Nothing was sent to that process. Give this run a free port: "
                    "E2E_WDA_PORT=<port>"
                )
            if told == self.port and ready(self.port):
                return "ready"
            time.sleep(pause)
        return "timeout"

    def stop(self):
        if self.process is not None and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                self.process.kill()
        if self.log is not None:
            self.log.close()
            self.log = None
