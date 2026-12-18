export interface Props {
    testID?: string;
    type: 'success' | 'info' | 'warning' | 'error';
    text: string | React.ReactNode;
    textDetail?: React.ReactNode;
    title?: string;
    buttons: {
        text: string;
        testID?: string;
        onPress?: () => void;
        type?: 'continue' | 'dismiss';
        light?: boolean;
        destructive?: boolean;
    }[];
    // the buttons one under the other, also when their texts are short enough for one row
    stackedButtons?: boolean;
    dismissOnBackdropPress?: boolean;
    onDismissed?: () => void;
}

export interface State {
    // the most height that the text of the alert gets, when the alert is higher than its screen; else undefined
    textMaxHeight?: number;
}
