package libs.bluetoothle;

import androidx.annotation.Nullable;

import java.util.Collection;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The device objects that the Android side must keep for the core (the core knows a device by its id only): the
 * devices of the scan and of the connections. Plain Java, tested in BluetoothLeDeviceListTest.
 *
 * The list has a limit: a sender can use a new address for each packet. A device above the limit is not kept
 * (and then gets no event: the core never hears of it). The list is cut back to the devices in use at the start
 * of each scan and at each end of the module, so that one scan with many addresses does not make the next
 * scans blind.
 */
public final class BluetoothLeDeviceList<T> {
    private final int max;
    private final Map<String, T> devices = new LinkedHashMap<>();

    public BluetoothLeDeviceList(int max) {
        this.max = max;
    }

    /** false: the list is full and this device is not in it. It is not kept. */
    public synchronized boolean put(String id, T device) {
        if (!devices.containsKey(id) && devices.size() >= max) {
            return false;
        }
        devices.put(id, device);
        return true;
    }

    @Nullable
    public synchronized T get(String id) {
        return devices.get(id);
    }

    /** Only the devices with these ids stay (the devices of the connections). */
    public synchronized void keepOnly(Collection<String> ids) {
        for (Iterator<String> it = devices.keySet().iterator(); it.hasNext(); ) {
            if (!ids.contains(it.next())) {
                it.remove();
            }
        }
    }

    public synchronized int size() {
        return devices.size();
    }
}
