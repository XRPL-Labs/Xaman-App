import fs from 'fs';
import path from 'path';

const directory = path.resolve(__dirname, '..');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
const files = fs.readdirSync(path.join(directory, 'translations')).filter((file) => file.endsWith('.json'));

// the texts of the dialogs that name the button
const TEXTS_THAT_NAME_THE_BUTTON = [
    ['account', 'defaultRippleReview'],
    ['asset', 'issuerLineBlocksTransfersExplanation'],
    ['asset', 'issuerLineRepairReserve'],
    ['asset', 'issuerDefaultRippleOff'],
    ['asset', 'issuerLineRepairOtherLines'],
    ['asset', 'issuerLineRepairOtherLinesRisk'],
];

// The "Fix" button of the token sheet (the dialog of a configuration warning). Its name was the English word
// in the code. The texts of the dialog name the button, so the button and the texts of a language must agree:
// a language whose texts say "Fix" keeps the button "Fix"; a language whose texts use its own word has its own
// word on the button.
describe('the name of the "Fix" button of the token sheet', () => {
    it('English keeps the word that the button had', () => {
        expect(read('en.json').asset.fix).toBe('Fix');
    });

    it.each(files)('%s: the button agrees with the texts that name it', (file) => {
        const messages = read(path.join('translations', file));
        const text = messages.asset.fix;
        expect(typeof text).toBe('string');
        expect(text.trim()).toBe(text);
        expect(text).not.toBe('');
        expect(text).not.toMatch(/[\r\n%{}]/);
        // a button: short
        expect(Array.from(text).length).toBeLessThanOrEqual(16);

        const textsSayFix = TEXTS_THAT_NAME_THE_BUTTON.some(([scope, key]) => /\bFix\b/.test(messages[scope][key]));
        if (textsSayFix) {
            expect(text).toBe('Fix');
        } else {
            expect(text).not.toBe('Fix');
        }
    });

    it('the rule has both kinds of language (it does not pass for an empty reason)', () => {
        const names = files.map((file) => read(path.join('translations', file)).asset.fix);
        expect(names.filter((name) => name === 'Fix').length).toBeGreaterThan(0);
        expect(names.filter((name) => name !== 'Fix').length).toBeGreaterThan(0);
    });
});
