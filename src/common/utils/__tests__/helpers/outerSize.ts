/**
 * Test helper: what sets the size of a rendered element, without what does not (colours, opacity, the
 * text itself, picture sources). A loading state and the loaded state of a component must give the same
 * result, else the content below the component moves when the data comes.
 */
import { StyleSheet } from 'react-native';
import { ReactTestRendererJSON } from 'react-test-renderer';

type Rendered = ReactTestRendererJSON | ReactTestRendererJSON[] | null;

export interface SizeNode {
    type: string;
    style: Record<string, unknown>;
    numberOfLines?: number;
    children: SizeNode[];
}

// style keys that set the size of an element, or the place and size of its children
const SIZE_KEY =
    // eslint-disable-next-line max-len
    /^(width|height|minWidth|minHeight|maxWidth|maxHeight|flex|flexGrow|flexShrink|flexBasis|flexDirection|flexWrap|padding\w*|margin\w*|border\w*Width|gap|rowGap|columnGap|alignItems|alignSelf|alignContent|justifyContent|position|top|bottom|left|right|aspectRatio|display|fontSize|fontFamily|fontWeight|fontStyle|lineHeight|letterSpacing)$/;

const sizeStyle = (style: unknown): Record<string, unknown> => {
    const flat = (StyleSheet.flatten(style as any) || {}) as Record<string, unknown>;
    return Object.keys(flat)
        .filter((key) => SIZE_KEY.test(key) && flat[key] !== undefined)
        .sort()
        .reduce((result: Record<string, unknown>, key) => ({ ...result, [key]: flat[key] }), {});
};

const sizeNode = (node: ReactTestRendererJSON): SizeNode => {
    const result: SizeNode = {
        type: node.type,
        style: sizeStyle(node.props.style),
        children: (node.children || [])
            .filter((child): child is ReactTestRendererJSON => typeof child === 'object' && child !== null)
            .map(sizeNode),
    };
    if (typeof node.props.numberOfLines === 'number') {
        result.numberOfLines = node.props.numberOfLines;
    }
    return result;
};

/**
 * The size tree of a `toJSON()` result of the test renderer (one element, or the elements of a fragment).
 */
export const sizeTree = (rendered: Rendered): SizeNode[] => {
    if (!rendered) return [];
    return (Array.isArray(rendered) ? rendered : [rendered]).map(sizeNode);
};

/**
 * The size style of the outer element (the first one of a fragment).
 */
export const outerStyle = (rendered: Rendered): Record<string, unknown> => sizeTree(rendered)[0]?.style ?? {};
