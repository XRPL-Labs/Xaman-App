import StyleService from '@services/StyleService';

import { AppSizes } from '@theme';
/* Constants ==================================================================== */
// The room of the handle, from the edge of the sheet to the content. The same on each screen size.
export const HANDLE_ABOVE = 8;
export const HANDLE_HEIGHT = 6;
export const HANDLE_BELOW = 12;
export const HANDLE_ROOM = HANDLE_ABOVE + HANDLE_HEIGHT + HANDLE_BELOW;
// The handle had 51 points (15 + 10 above, 6, 10 + 10 below). Each caller gives the height of its sheet with
// that room in it. The sheet is lower by the difference, so the content of each sheet keeps the room it had.
export const HANDLE_ROOM_BEFORE = 51;
export const HANDLE_ROOM_SAVED = HANDLE_ROOM_BEFORE - HANDLE_ROOM;

/* Styles ==================================================================== */
const styles = StyleService.create({
    container: {
        backgroundColor: '$background',
        borderTopLeftRadius: 30,
        borderTopRightRadius: 30,
        borderColor: '$tint',
        borderWidth: 1,
        shadowColor: '$grey',
        shadowOffset: { width: 0, height: 0 },
        shadowRadius: 5,
        shadowOpacity: 0.3,
        padding: 15,
        // the handle row has the space above the handle: a drag can start at the edge of the sheet
        paddingTop: 0,
        paddingBottom: AppSizes.safeAreaBottomInset,
    },
    shadowContent: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        backgroundColor: '$darkGrey',
    },
    panel: {
        position: 'absolute',
        left: 0,
        right: 0,
    },
    panelHeader: {
        alignItems: 'center',
        paddingTop: HANDLE_ABOVE,
        paddingBottom: HANDLE_BELOW,
    },
    panelHandle: {
        width: 40,
        height: HANDLE_HEIGHT,
        borderRadius: 4,
        backgroundColor: '$grey',
    },
});

export default styles;
