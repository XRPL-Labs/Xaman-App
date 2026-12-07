/**
 * Feature test: Bluetooth LE (issue 745)
 *
 * A test page for the native Bluetooth LE module (docs/bluetooth-le.md), for two phones that both show this
 * page: one is the peripheral (it adds the test service and advertises it), the other is the central (it scans
 * for the test service, connects, reads, writes and listens).
 *
 * - Every control calls one public function of `@common/libs/bluetoothLe` and shows the raw result or the raw
 *   error of that call in its box. The events of the module show in the log.
 * - The page uses its own test service and a fixed test message only (testService.ts). It never reads, shows
 *   or changes an account, a key, the vault of the user or a sign request.
 * - Nothing runs at import. The first call (`getState()`, which starts nothing and asks nothing) comes when the
 *   user opens the page. The permission question of the OS comes only from the "Request permission" button.
 * - When the user leaves the page, the listeners go and `stopAll()` ends the scan, the advertisement, the
 *   services and every connection.
 * - A device near sets the rate of the events. So an event renders nothing by itself: the log keeps its entry
 *   (EventLog.tsx), the page keeps what the event changed, and both show on a timer. The answer to a request
 *   of a central goes out at once, it never waits for that timer.
 *
 * The page is built in this folder only: see README.md of the Feature tests folder for the rules.
 */
import React, { Component } from 'react';
import { Text, View } from 'react-native';

import { AppScreens } from '@common/constants';
import BluetoothLe, {
    BluetoothLeCharacteristicRef,
    BluetoothLeEventName,
    BluetoothLeEvents,
    BluetoothLeScanResult,
    BluetoothLeState,
} from '@common/libs/bluetoothLe';

import { Button, Switch } from '@components/General';

import { FeatureTestScreen, ResultBox } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';

import {
    BURST_COUNT,
    EVENT_NAMES,
    FLUSH_MS,
    HOLD_NEW_CONNECTIONS_MS,
    SCAN_TIMEOUT_MS,
    TEST_CHARACTERISTICS,
    TEST_NAME,
    TEST_SERVICE,
    TEXTS,
    knownTestValue,
    longValueHex,
    notificationHex,
    testMessageHex,
    testService,
} from './testService';

import EventLog from './EventLog';
import styles from './styles';

/* constants ==================================================================== */
const PAGE = FEATURE_TEST_PAGES.Bluetooth;

// every test id of the page starts with the root test id
const id = (name: string) => `${PAGE.viewTestID}-${name}`;

/* types ==================================================================== */
export interface Props {}

interface CallRecord {
    title: string;
    result?: unknown;
    error?: unknown;
}

type ModulePresence = 'unknown' | 'present' | 'absent';

export interface State {
    module: ModulePresence;
    // the box of each call, by the name of the call
    calls: { [name: string]: CallRecord };
    // the devices of the last scan, in the order in which they came
    devices: BluetoothLeScanResult[];
    // the device that the controls of the central role work on
    deviceId?: string;
    holdNewConnections: boolean;
    answerRequests: boolean;
    // the last value that came from the other phone
    received?: unknown;
}

type ButtonSpec = [name: string, label: string, onPress: () => void];

/* Component ==================================================================== */
class BluetoothTestView extends Component<Props, State> {
    static screenName = AppScreens.Settings.FeatureTests.Bluetooth;

    private mounted = false;
    private removeListeners: Array<() => void> = [];
    private callCount = 0;
    private notifyCount = 0;
    // what a read of the echo characteristic gives: the last value that a central wrote to it
    private echoValue: string | undefined;

    // What the events changed since the last tick of the timer. The state gets it in one go (`show`).
    private devices: BluetoothLeScanResult[] = [];
    private lastReceived: unknown;
    private lastAnswer: CallRecord | undefined;
    private forgetDevice = false;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private log = React.createRef<EventLog>();

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    constructor(props: Props) {
        super(props);

        this.state = {
            module: 'unknown',
            calls: {},
            devices: [],
            deviceId: undefined,
            holdNewConnections: false,
            answerRequests: true,
            received: undefined,
        };
    }

    componentDidMount() {
        this.mounted = true;

        // a listener alone starts nothing: it is a function in a list of the JS layer
        this.removeListeners = EVENT_NAMES.map((name) =>
            BluetoothLe.addListener(name, (payload) => this.onEvent(name, payload)),
        );

        // the state: it starts nothing and never shows the permission question
        this.getState();
    }

    componentWillUnmount() {
        this.mounted = false;

        this.removeListeners.forEach((remove) => remove());
        this.removeListeners = [];

        if (this.timer !== undefined) {
            clearTimeout(this.timer);
            this.timer = undefined;
        }

        // The end of everything that the page started: the scan, the advertisement, the services and every
        // connection. It resolves when nothing is going, in every state of the device.
        BluetoothLe.stopAll().catch(() => {});
    }

    /* Calls ==================================================================== */

    /**
     * One call of the module: its box shows "running", then the raw result or the raw error.
     * Resolves true when the call resolved.
     */
    private run = async (name: string, work: () => Promise<unknown>, label = name): Promise<boolean> => {
        const head = this.nextHead(label);
        this.setCall(name, { title: `${head} · ${TEXTS.running}` });

        const record = await this.settle(head, work);
        this.setCall(name, record);
        return record.error === undefined;
    };

    private nextHead = (label: string): string => {
        this.callCount += 1;
        return `${label} · call ${this.callCount}`;
    };

    // the box of a call that ended: its time, and the raw result or the raw error
    private settle = async (head: string, work: () => Promise<unknown>): Promise<CallRecord> => {
        const started = Date.now();
        let outcome: Omit<CallRecord, 'title'>;
        try {
            const result = await work();
            outcome = { result: result === undefined ? TEXTS.resolvedNoValue : result };
        } catch (error) {
            outcome = { error: error === undefined ? TEXTS.rejectedNoValue : error };
        }
        return { title: `${head} · ${Date.now() - started} ms`, ...outcome };
    };

    private setCall = (name: string, record: CallRecord) => {
        if (!this.mounted) return;
        this.setState(({ calls }) => ({ calls: { ...calls, [name]: record } }));
    };

    // The device id for a call. Without a selected device the call gets an empty id: the module refuses it
    // (INVALID_VALUE) and the box shows that error.
    private device = (): string => {
        const { deviceId } = this.state;
        return deviceId ?? '';
    };

    private ref = (characteristic: string): BluetoothLeCharacteristicRef => ({
        deviceId: this.device(),
        service: TEST_SERVICE,
        characteristic,
    });

    /* State and permission ==================================================================== */

    private isSupported = () => this.run('isSupported', () => BluetoothLe.isSupported());

    private getState = async () => {
        let state: BluetoothLeState | undefined;
        await this.run('getState', async () => {
            state = await BluetoothLe.getState();
            return state;
        });
        if (state && this.mounted) {
            this.setState({ module: state.unsupportedReason === 'noModule' ? 'absent' : 'present' });
        }
    };

    private getPermissionStatus = () => this.run('getPermissionStatus', () => BluetoothLe.getPermissionStatus());

    // the only control that can show the permission question of the OS
    private requestPermission = () => this.run('requestPermission', () => BluetoothLe.requestPermission());

    /* Peripheral role ==================================================================== */

    private addService = () => this.run('addService', () => BluetoothLe.addService(testService()));

    private removeAllServices = () => this.run('removeAllServices', () => BluetoothLe.removeAllServices());

    // The services go and come back in the same moment: both calls go to the module before one has its answer.
    private restartService = () =>
        this.run('restartService', async () => {
            const settle = (call: Promise<unknown>) =>
                call.then(
                    (result) => ({ result: result === undefined ? TEXTS.resolvedNoValue : result }),
                    (error) => ({ error }),
                );
            const removed = settle(BluetoothLe.removeAllServices());
            const added = settle(BluetoothLe.addService(testService()));
            return { removeAllServices: await removed, addService: await added };
        });

    private startAdvertising = () => {
        const { holdNewConnections } = this.state;
        return this.run('startAdvertising', () =>
            BluetoothLe.startAdvertising({
                serviceUuid: TEST_SERVICE,
                localName: TEST_NAME,
                ...(holdNewConnections ? { holdNewConnectionsMs: HOLD_NEW_CONNECTIONS_MS } : {}),
            }),
        );
    };

    private stopAdvertising = () => this.run('stopAdvertising', () => BluetoothLe.stopAdvertising());

    private nextNotification = (): string => {
        this.notifyCount = (this.notifyCount + 1) % 10000;
        return notificationHex(this.notifyCount);
    };

    private notify = () =>
        this.run('notify', () =>
            BluetoothLe.notify(
                { service: TEST_SERVICE, characteristic: TEST_CHARACTERISTICS.notify },
                this.nextNotification(),
            ),
        );

    // many notifications in one go: more than the central gives to its JS in one second (`valuesDropped`)
    private notifyBurst = () =>
        this.run('notifyBurst', () =>
            this.burst(() =>
                BluetoothLe.notify(
                    { service: TEST_SERVICE, characteristic: TEST_CHARACTERISTICS.notify },
                    this.nextNotification(),
                ),
            ),
        );

    /* Central role ==================================================================== */

    private startScan = async () => {
        let scan: { scanId: number } | undefined;
        await this.run('startScan', async () => {
            scan = await BluetoothLe.startScan({ serviceUuids: [TEST_SERVICE], timeoutMs: SCAN_TIMEOUT_MS });
            return scan;
        });
        // The new scan started: the module forgot the devices of the scan before it. (A start that was
        // refused, for example BUSY for a second tap, changes nothing.)
        if (scan) this.forgetDevices(scan.scanId);
    };

    /**
     * The module forgot its devices: the list and the selection of the page go.
     * @param scanId the scan that started now: a result of it that came before this call stays
     */
    private forgetDevices = (scanId?: number) => {
        this.devices = this.devices.filter((device) => scanId !== undefined && device.scanId === scanId);
        this.forgetDevice = false;
        if (this.mounted) this.setState({ devices: this.devices, deviceId: undefined });
    };

    private stopScan = () => this.run('stopScan', () => BluetoothLe.stopScan());

    private connect = () => {
        const deviceId = this.device();
        return this.run('connect', () => BluetoothLe.connect(deviceId));
    };

    private discover = () => {
        const deviceId = this.device();
        return this.run('discover', () => BluetoothLe.discover(deviceId, { serviceUuids: [TEST_SERVICE] }));
    };

    private read = (characteristic: string, label: string) => {
        const ref = this.ref(characteristic);
        return this.run('read', () => BluetoothLe.read(ref), label);
    };

    private readFixed = () => this.read(TEST_CHARACTERISTICS.fixed, 'read (fixed value)');

    private readEcho = () => this.read(TEST_CHARACTERISTICS.echo, 'read (echo value)');

    // The order that the module asks of a central: stop the scan, connect, discover, and the first request at
    // once after it (an Android 14 peripheral ends a link with no request after 1 second).
    private connectInOneGo = async () => {
        // each step only when the step before it worked and the page is still there
        await this.stopScan();
        if (!this.mounted || !(await this.connect())) return;
        if (!this.mounted || !(await this.discover())) return;
        if (!this.mounted) return;
        await this.readFixed();
    };

    private requestMtu = () => {
        const deviceId = this.device();
        return this.run('requestMtu', () => BluetoothLe.requestMtu(deviceId));
    };

    private readRssi = () => {
        const deviceId = this.device();
        return this.run('readRssi', () => BluetoothLe.readRssi(deviceId));
    };

    private writeMessage = () => {
        const ref = this.ref(TEST_CHARACTERISTICS.echo);
        return this.run('write', () => BluetoothLe.write(ref, testMessageHex()), 'write (test message)');
    };

    private writeLong = () => {
        const ref = this.ref(TEST_CHARACTERISTICS.echo);
        return this.run('write', () => BluetoothLe.write(ref, longValueHex()), 'write (512 bytes)');
    };

    private writeWithoutResponse = () => {
        const ref = this.ref(TEST_CHARACTERISTICS.fast);
        return this.run('writeWithoutResponse', () =>
            BluetoothLe.write(ref, testMessageHex(), { withResponse: false }),
        );
    };

    // many writes without response in one go: more than the peripheral gives to its JS in one second
    private writeBurst = () => {
        const ref = this.ref(TEST_CHARACTERISTICS.fast);
        return this.run('writeBurst', () =>
            this.burst(() => BluetoothLe.write(ref, testMessageHex(), { withResponse: false })),
        );
    };

    private subscribe = () => {
        const ref = this.ref(TEST_CHARACTERISTICS.notify);
        return this.run('subscribe', () => BluetoothLe.subscribe(ref));
    };

    private unsubscribe = () => {
        const ref = this.ref(TEST_CHARACTERISTICS.notify);
        return this.run('unsubscribe', () => BluetoothLe.unsubscribe(ref));
    };

    private disconnect = () => {
        const deviceId = this.device();
        return this.run('disconnect', () => BluetoothLe.disconnect(deviceId));
    };

    /* All ==================================================================== */

    private stopAll = async () => {
        // everything of the module ended, also its list of devices
        if (await this.run('stopAll', () => BluetoothLe.stopAll())) this.forgetDevices();
    };

    /**
     * BURST_COUNT calls that all go to the module before the first one has its answer. Resolves with the
     * numbers, and with the first raw result and the first raw error.
     */
    private burst = async (call: () => Promise<unknown>) => {
        const tally: { resolved: number; rejected: number; firstResult?: unknown; firstError?: unknown } = {
            resolved: 0,
            rejected: 0,
        };
        const onResolved = (result: unknown) => {
            if (tally.resolved === 0) tally.firstResult = result;
            tally.resolved += 1;
        };
        const onRejected = (error: unknown) => {
            if (tally.rejected === 0) tally.firstError = error;
            tally.rejected += 1;
        };

        await Promise.all(Array.from({ length: BURST_COUNT }, () => call().then(onResolved, onRejected)));

        return { calls: BURST_COUNT, ...tally };
    };

    /* Events ==================================================================== */

    /**
     * An event renders nothing by itself. The log keeps its entry, the page keeps what the event changed
     * (`later`), and both show on a timer.
     */
    private onEvent = <K extends BluetoothLeEventName>(name: K, payload: BluetoothLeEvents[K]) => {
        if (!this.mounted) return;

        this.log.current?.add(name, payload);

        switch (name) {
            case 'scanResult':
                this.onScanResult(payload as BluetoothLeEvents['scanResult']);
                break;
            case 'readRequest':
                this.onReadRequest(payload as BluetoothLeEvents['readRequest']);
                break;
            case 'writeRequest':
                this.onWriteRequest(payload as BluetoothLeEvents['writeRequest']);
                break;
            case 'valueChanged':
                this.onValueChanged(payload as BluetoothLeEvents['valueChanged']);
                break;
            case 'stopped':
                // everything of the module ended, also its list of devices: the ids of the page are of no use
                this.devices = [];
                this.forgetDevice = true;
                this.later();
                break;
            default:
                break;
        }
    };

    // what the events changed goes to the state at the next tick of the timer, in one go
    private later = () => {
        if (!this.mounted || this.timer !== undefined) return;
        this.timer = setTimeout(this.show, FLUSH_MS);
    };

    private show = () => {
        this.timer = undefined;
        if (!this.mounted) return;

        const { devices, lastReceived, lastAnswer, forgetDevice } = this;
        this.forgetDevice = false;
        this.setState(({ calls, deviceId }) => ({
            devices,
            deviceId: forgetDevice ? undefined : deviceId,
            received: lastReceived,
            calls: lastAnswer && calls.respond !== lastAnswer ? { ...calls, respond: lastAnswer } : calls,
        }));
    };

    private onScanResult = (result: BluetoothLeScanResult) => {
        const index = this.devices.findIndex((device) => device.deviceId === result.deviceId);
        const next = this.devices.slice();
        if (index === -1) {
            next.push(result);
        } else {
            next[index] = result;
        }
        this.devices = next;
        this.later();
    };

    // The value comes from a device that the page did not check: hex, and text only for a test value of the page.
    private received = (event: string, characteristic: string, value: string) => {
        this.lastReceived = {
            event,
            characteristic,
            bytes: value.length / 2,
            value,
            testValue: knownTestValue(value),
        };
        this.later();
    };

    private onValueChanged = (event: BluetoothLeEvents['valueChanged']) => {
        this.received('valueChanged', event.characteristic, event.value);
    };

    /**
     * The answer to a request of a central. It goes out at once; its box shows at the next tick of the timer
     * (the last answer of that time).
     */
    private answer = (label: string, work: () => Promise<unknown>) => {
        this.settle(this.nextHead(label), work).then((record) => {
            this.lastAnswer = record;
            this.later();
        });
    };

    // A read of the echo characteristic: the last value that a central wrote, or the test message.
    private onReadRequest = (request: BluetoothLeEvents['readRequest']) => {
        const { answerRequests } = this.state;
        // switch off: no answer, for the time limit of the module (`requestTimedOut` here, an error there)
        if (!answerRequests) return;

        if (request.characteristic === TEST_CHARACTERISTICS.echo) {
            const value = this.echoValue ?? testMessageHex();
            this.answer('respond (read)', () => BluetoothLe.respond(request.requestId, { value }));
        } else {
            this.answer('respond (read, not supported)', () =>
                BluetoothLe.respond(request.requestId, { status: 'requestNotSupported' }),
            );
        }
    };

    private onWriteRequest = (request: BluetoothLeEvents['writeRequest']) => {
        const { answerRequests } = this.state;

        this.received('writeRequest', request.characteristic, request.value);
        if (request.characteristic === TEST_CHARACTERISTICS.echo) {
            this.echoValue = request.value;
        }

        // a write without response has no request id: no answer is needed
        if (request.requestId === null || !answerRequests) return;
        const { requestId } = request;
        this.answer('respond (write)', () => BluetoothLe.respond(requestId, { status: 'success' }));
    };

    /* Switches ==================================================================== */

    private onHoldChange = (value: boolean) => {
        this.setState({ holdNewConnections: value });
    };

    private onAnswerChange = (value: boolean) => {
        this.setState({ answerRequests: value });
    };

    private selectDevice = (deviceId: string) => {
        this.setState({ deviceId });
    };

    /* Render ==================================================================== */

    private renderButtons = (buttons: ButtonSpec[]) => (
        <View style={styles.buttons}>
            {buttons.map(([name, label, onPress]) => (
                <Button
                    key={name}
                    testID={id(`${name}-button`)}
                    label={label}
                    onPress={onPress}
                    light
                    roundedSmall
                    allowFontScaling
                    style={styles.button}
                />
            ))}
        </View>
    );

    private renderBox = (name: string) => {
        const { calls } = this.state;
        const record = calls[name];
        return (
            <ResultBox
                testID={id(`${name}-box`)}
                title={record?.title ?? name}
                result={record?.result}
                error={record?.error}
            />
        );
    };

    // the buttons of one call, and the box of that call under them
    private renderCall = (name: string, buttons: ButtonSpec[]) => (
        <View key={name}>
            {this.renderButtons(buttons)}
            {this.renderBox(name)}
        </View>
    );

    private renderSwitch = (name: string, label: string, checked: boolean, onChange: (value: boolean) => void) => (
        <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>{label}</Text>
            <Switch testID={id(`${name}-switch`)} accessibilityLabel={label} checked={checked} onChange={onChange} />
        </View>
    );

    private renderDevices = () => {
        const { devices, deviceId } = this.state;

        return (
            <View testID={id('devices')} style={styles.devices}>
                {devices.length === 0 && (
                    <Text testID={id('devices-empty')} style={styles.note}>
                        {TEXTS.noDevices}
                    </Text>
                )}
                {devices.map((device, index) => (
                    <Button
                        key={device.deviceId}
                        testID={id(`device-${index}-button`)}
                        label={`${device.name ?? TEXTS.noName} · ${device.rssi} dBm · ${device.deviceId}`}
                        onPress={() => this.selectDevice(device.deviceId)}
                        light={device.deviceId !== deviceId}
                        secondary={device.deviceId === deviceId}
                        isSelected={device.deviceId === deviceId}
                        roundedSmall
                        allowFontScaling
                        numberOfLines={3}
                        style={styles.button}
                    />
                ))}
                <Text testID={id('selected-device')} selectable style={styles.note}>
                    {deviceId ?? TEXTS.noDevice}
                </Text>
            </View>
        );
    };

    private renderModule = () => {
        const { module } = this.state;
        return (
            <ResultBox
                testID={id('module-box')}
                title="Native module"
                result={module === 'present' ? TEXTS.modulePresent : undefined}
                error={module === 'absent' ? TEXTS.moduleAbsent : undefined}
            />
        );
    };

    render() {
        const { holdNewConnections, answerRequests, received } = this.state;

        return (
            <FeatureTestScreen page={PAGE}>
                <Text testID={id('intro')} style={styles.note}>
                    {TEXTS.intro}
                </Text>
                <Text testID={id('caution')} style={styles.note}>
                    {TEXTS.caution}
                </Text>

                <Text accessibilityRole="header" style={styles.sectionTitle}>
                    {TEXTS.sections.state}
                </Text>
                {this.renderModule()}
                {this.renderCall('isSupported', [['is-supported', 'Is supported', this.isSupported]])}
                {this.renderCall('getState', [['get-state', 'Get state', this.getState]])}
                {this.renderCall('getPermissionStatus', [
                    ['get-permission-status', 'Get permission status', this.getPermissionStatus],
                ])}
                {this.renderCall('requestPermission', [
                    ['request-permission', 'Request permission', this.requestPermission],
                ])}

                <Text accessibilityRole="header" style={styles.sectionTitle}>
                    {TEXTS.sections.peripheral}
                </Text>
                {this.renderCall('addService', [['add-service', 'Add test service', this.addService]])}
                {this.renderSwitch('hold', TEXTS.holdSwitch, holdNewConnections, this.onHoldChange)}
                {this.renderCall('startAdvertising', [
                    ['start-advertising', 'Start advertising', this.startAdvertising],
                ])}
                {this.renderCall('stopAdvertising', [['stop-advertising', 'Stop advertising', this.stopAdvertising]])}
                {this.renderSwitch('answer', TEXTS.answerSwitch, answerRequests, this.onAnswerChange)}
                {this.renderBox('respond')}
                {this.renderCall('notify', [['notify', 'Send notification', this.notify]])}
                {this.renderCall('notifyBurst', [
                    ['notify-burst', `Send ${BURST_COUNT} notifications in one go`, this.notifyBurst],
                ])}
                {this.renderCall('removeAllServices', [
                    ['remove-all-services', 'Remove all services', this.removeAllServices],
                ])}
                {this.renderCall('restartService', [
                    ['restart-service', 'Remove and add the service in the same moment', this.restartService],
                ])}

                <Text accessibilityRole="header" style={styles.sectionTitle}>
                    {TEXTS.sections.central}
                </Text>
                {this.renderCall('startScan', [['start-scan', 'Start scan', this.startScan]])}
                {this.renderCall('stopScan', [['stop-scan', 'Stop scan', this.stopScan]])}
                {this.renderDevices()}
                {this.renderButtons([
                    ['connect-in-one-go', 'Connect, discover and read in one go', this.connectInOneGo],
                ])}
                <Text style={styles.note}>{TEXTS.oneGoNote}</Text>
                {this.renderCall('connect', [['connect', 'Connect only', this.connect]])}
                {this.renderCall('discover', [['discover', 'Discover', this.discover]])}
                {this.renderCall('requestMtu', [['request-mtu', 'Request MTU', this.requestMtu]])}
                {this.renderCall('read', [
                    ['read-fixed', 'Read fixed value', this.readFixed],
                    ['read-echo', 'Read echo value', this.readEcho],
                ])}
                {this.renderCall('write', [
                    ['write-message', 'Write test message', this.writeMessage],
                    ['write-long', 'Write 512 bytes', this.writeLong],
                ])}
                {this.renderCall('writeWithoutResponse', [
                    ['write-without-response', 'Write without response', this.writeWithoutResponse],
                ])}
                {this.renderCall('writeBurst', [
                    ['write-burst', `Write ${BURST_COUNT} times without response in one go`, this.writeBurst],
                ])}
                {this.renderCall('subscribe', [['subscribe', 'Subscribe', this.subscribe]])}
                {this.renderCall('unsubscribe', [['unsubscribe', 'Unsubscribe', this.unsubscribe]])}
                {this.renderCall('readRssi', [['read-rssi', 'Read RSSI', this.readRssi]])}
                {this.renderCall('disconnect', [['disconnect', 'Disconnect', this.disconnect]])}

                <Text accessibilityRole="header" style={styles.sectionTitle}>
                    {TEXTS.sections.received}
                </Text>
                <ResultBox testID={id('received-box')} title={TEXTS.receivedTitle} result={received} />

                <Text accessibilityRole="header" style={styles.sectionTitle}>
                    {TEXTS.sections.all}
                </Text>
                {this.renderCall('stopAll', [['stop-all', 'Stop all', this.stopAll]])}

                <Text accessibilityRole="header" style={styles.sectionTitle}>
                    {TEXTS.sections.log}
                </Text>
                <EventLog ref={this.log} testID={id} />
            </FeatureTestScreen>
        );
    }
}

/* Export Component ==================================================================== */
export default BluetoothTestView;
