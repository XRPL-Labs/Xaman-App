// The details screen shows list items, and a list item opens the details screen: a cycle of long standing.
// To take it away the two need another structure; no change here.
// eslint-disable-next-line import/no-cycle
import TransactionDetailsView from './DetailsView';
import { Props as TransactionDetailsViewProps } from './types';

export type { TransactionDetailsViewProps };
export default TransactionDetailsView;
