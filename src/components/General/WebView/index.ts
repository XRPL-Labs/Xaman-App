// the named export `WebView` of that file is a type (the handle); the default export is the component
// eslint-disable-next-line import/no-named-as-default
import WebView from './WebView';
import WebViewBrowser from './WebViewBrowser';

export { WebView, WebViewBrowser };
export type { WebViewHandle, WebViewProps } from './WebView';
