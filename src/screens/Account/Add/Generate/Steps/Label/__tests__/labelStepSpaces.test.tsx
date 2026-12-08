/**
 * The account label of a new account takes spaces (issue 801).
 *
 * The step trimmed the label at each change of the text, so the space that the user typed after a word was gone
 * before the next word came. The label is now trimmed one time, when the user goes on.
 */
import { AppConfig } from '@common/constants';

import LabelStep from '../LabelStep';

jest.mock('@components/General', () => ({
    Button: 'Button',
    Spacer: 'Spacer',
    TextInput: 'TextInput',
    KeyboardAwareScrollView: 'KeyboardAwareScrollView',
    Footer: 'Footer',
}));

const mount = () => {
    const step = new LabelStep({}) as any;
    step.setState = (next: any) => Object.assign(step.state, next);
    step.context = {
        goNext: jest.fn(),
        goBack: jest.fn(),
        setLabel: jest.fn((label: string, done: () => void) => done()),
    };
    return step;
};

describe('[Generate account] label step', () => {
    it('keeps the space that the user types after a word', () => {
        const step = mount();

        step.onLabelTextChange('My');
        step.onLabelTextChange('My ');
        expect(step.state.label).toBe('My ');

        step.onLabelTextChange('My account');
        expect(step.state.label).toBe('My account');
    });

    it('takes out a line break and keeps the limit of the label', () => {
        const step = mount();

        step.onLabelTextChange('My\naccount');
        expect(step.state.label).toBe('Myaccount');

        step.onLabelTextChange('a b '.repeat(40));
        expect(step.state.label).toHaveLength(AppConfig.accountLabelLimit);
    });

    it('saves the label without spaces at the start and the end', () => {
        const step = mount();

        step.onLabelTextChange('  My second account  ');
        step.goNext();

        expect(step.context.setLabel).toHaveBeenCalledTimes(1);
        expect(step.context.setLabel.mock.calls[0][0]).toBe('My second account');
        expect(step.context.goNext).toHaveBeenCalledWith('FinishStep');
    });
});
