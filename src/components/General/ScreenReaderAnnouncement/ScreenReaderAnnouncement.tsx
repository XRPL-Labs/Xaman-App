/**
 * Says a message to screen readers when it appears (e.g. the outcome of a transaction).
 * Renders nothing, so nothing changes on screen.
 *
 * Never pass a secret: on Android every accessibility service receives announcements.
 */
import { useEffect } from 'react';

import { Announce } from '@common/helpers/accessibility';

interface Props {
    message: string;
    // give a screen change time to settle, so the announcement isn't cut off
    delay?: number;
}

const ScreenReaderAnnouncement = ({ message, delay = 500 }: Props) => {
    useEffect(() => {
        // Not while the screen is under the lock screen: the message is said when the user is in the
        // unlocked app again, if this element is still there.
        let wanted = true;
        const timeout = setTimeout(() => Announce(message, { stillWanted: () => wanted }), delay);
        return () => {
            wanted = false;
            clearTimeout(timeout);
        };
    }, [message, delay]);

    return null;
};

export default ScreenReaderAnnouncement;
