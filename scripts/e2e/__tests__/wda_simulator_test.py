#!/usr/bin/env python3
# Tests of scripts/e2e/wda_simulator.py: the WebDriverAgent of a run is only "ready" when it is the one of this run.
#   python3 scripts/e2e/__tests__/wda_simulator_test.py
import http.server, os, sys, tempfile, threading, unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import wda_simulator  # noqa: E402


class Status(http.server.BaseHTTPRequestHandler):
    """A process that answers /status as a ready WebDriverAgent does: the agent of ANOTHER run."""

    def do_GET(self):
        body = b'{"value": {"ready": true}}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


class Process:
    """The process of the agent: alive until `ended` is set."""

    def __init__(self, ended=False):
        self.ended = ended
        self.terminated = False

    def poll(self):
        return 1 if self.ended else None

    def terminate(self):
        self.terminated = True
        self.ended = True

    def wait(self, timeout=None):
        return 1

    def kill(self):
        self.ended = True


class WdaSimulatorTest(unittest.TestCase):
    def setUp(self):
        self.server = http.server.HTTPServer(("127.0.0.1", 0), Status)
        self.port = str(self.server.server_address[1])
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.log = tempfile.NamedTemporaryFile("w", suffix=".log", delete=False)
        self.addCleanup(self.server.shutdown)
        self.addCleanup(lambda: os.remove(self.log.name))
        self.addCleanup(lambda: os.environ.pop("E2E_WDA_PORT", None))

    def agent(self, port, process, log_start=0):
        agent = wda_simulator.Agent("/nowhere", "UDID", port, self.log.name)
        agent.process, agent.log_start = process, log_start
        return agent

    def say(self, text):
        self.log.write(text)
        self.log.flush()

    def free_port(self):
        other = http.server.HTTPServer(("127.0.0.1", 0), Status)
        port = str(other.server_address[1])
        other.server_close()
        return port

    def test_port_is_the_default_or_the_one_of_the_environment(self):
        os.environ.pop("E2E_WDA_PORT", None)
        self.assertEqual(wda_simulator.port(), "8100")
        os.environ["E2E_WDA_PORT"] = "8123"
        self.assertEqual(wda_simulator.port(), "8123")
        for bad in ("", "abc", "80", "70000", "8100;rm"):
            os.environ["E2E_WDA_PORT"] = bad
            with self.assertRaises(SystemExit):
                wda_simulator.port()

    def test_a_port_that_answers_stops_the_run_before_anything_starts(self):
        self.assertTrue(wda_simulator.answers(self.port))
        with self.assertRaises(SystemExit) as stop:
            wda_simulator.stop_if_port_taken(self.port)
        self.assertIn("port " + self.port + " is taken", str(stop.exception))
        # a free port: nothing happens
        free = self.free_port()
        self.assertFalse(wda_simulator.answers(free))
        wda_simulator.stop_if_port_taken(free)

    def test_the_port_the_agent_tells_is_read_from_its_own_part_of_the_log(self):
        self.assertIsNone(wda_simulator.listens_on(self.log.name))
        self.say("x\nServerURLHere->http://192.0.2.1:8100<-ServerURLHere\n")
        self.assertEqual(wda_simulator.listens_on(self.log.name), "8100")
        # an earlier try is in the log: only what comes after the start of this try counts
        start = os.path.getsize(self.log.name)
        self.assertIsNone(wda_simulator.listens_on(self.log.name, start))
        self.say("ServerURLHere->http://192.0.2.1:8101<-ServerURLHere\n")
        self.assertEqual(wda_simulator.listens_on(self.log.name, start), "8101")
        self.assertIsNone(wda_simulator.listens_on("/nowhere/no.log"))

    def test_another_agent_that_answers_on_the_port_is_not_taken_for_ready(self):
        # something answers "ready" on the port, but the agent of this run did not say that it listens there
        agent = self.agent(self.port, Process())
        self.assertEqual(agent.wait(seconds=0.6, pause=0.1), "timeout")

    def test_the_agent_of_this_run_on_another_port_stops_the_run(self):
        # the port was taken between the check and the start: the agent of this run went to the next port
        process = Process()
        agent = self.agent(self.port, process)
        self.say(f"ServerURLHere->http://192.0.2.1:{int(self.port) + 1}<-ServerURLHere\n")
        with self.assertRaises(SystemExit) as stop:
            agent.wait(seconds=2, pause=0.1)
        self.assertIn("listens on port " + str(int(self.port) + 1), str(stop.exception))
        self.assertTrue(process.terminated)

    def test_the_agent_of_this_run_on_its_port_is_ready(self):
        agent = self.agent(self.port, Process())
        self.say(f"ServerURLHere->http://192.0.2.1:{self.port}<-ServerURLHere\n")
        self.assertEqual(agent.wait(seconds=2, pause=0.1), "ready")

    def test_the_wait_stops_when_the_process_of_the_agent_has_ended(self):
        # also when another agent answers on the port, and also when the log has the port of an earlier try
        self.say(f"ServerURLHere->http://192.0.2.1:{self.port}<-ServerURLHere\n")
        agent = self.agent(self.port, Process(ended=True))
        self.assertEqual(agent.wait(seconds=30, pause=0.1), "ended")


if __name__ == "__main__":
    unittest.main()
