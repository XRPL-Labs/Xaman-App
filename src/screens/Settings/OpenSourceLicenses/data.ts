/**
 * The data behind Settings > Open Source Licenses (issue 645).
 *
 * licenses.json is made by scripts/oss-licenses.js from the lock files and the hand-kept list; it is never edited
 * by hand. It holds every component for both platforms; a phone shows the components of its own platform.
 * A licence text is stored as a list of paragraphs ("chunks"), and a paragraph that many texts share is in the
 * file once.
 */
import { Platform } from 'react-native';

/* Types ==================================================================== */
export interface LicenseComponent {
    /** name */
    n: string;
    /** version, can be empty */
    v: string;
    /** licence name */
    l: string;
    /** copyright lines */
    c: string[];
    /** ids of its licence texts */
    t: string[];
    /** the platform that ships it */
    p: 'ios' | 'android' | 'both';
    /** where it comes from: npm, pod, maven, bundled, vendored, prebuilt, font, data, icons */
    k: string;
    /** the libraries that hold it (a component inside another library) */
    i?: string[];
}

export interface LicensesData {
    format: number;
    /** paragraph id → paragraph */
    chunks: { [id: string]: string };
    /** text id → the ids of its paragraphs */
    texts: { [id: string]: string[] };
    components: LicenseComponent[];
}

export interface LicenseParagraph {
    text: string;
    /** the first row of a licence text: a line goes above it */
    first: boolean;
    /** the next part of a long paragraph: no space above it */
    more: boolean;
}

/* Data ==================================================================== */
let cached: LicensesData | undefined;

/** The file is large: it is read the first time the screen opens, not when the app starts. */
export const getLicensesData = (): LicensesData => {
    if (!cached) {
        // eslint-disable-next-line global-require
        cached = require('./licenses.json') as LicensesData;
    }
    return cached;
};

export const componentsForPlatform = (data: LicensesData, platform: string = Platform.OS): LicenseComponent[] => {
    return data.components.filter((component) => component.p === 'both' || component.p === platform);
};

const LIST_OR_NOTICE_LINE = /^(?:[-*•+]|\(?[0-9a-zA-Z]{1,3}[.)])\s|^(?:copyright\b|\(c\)|©)/i;

/**
 * A paragraph as the screen shows it.
 * Licence files have fixed line ends for a wide page. On a phone such a paragraph breaks at two places in each
 * line. A paragraph of plain sentences is shown as one flowing paragraph: the same words in the same order.
 * Every other paragraph is shown as it is: a line that starts with a space, a list, a block of short lines, and
 * a block of copyright lines (each holder stays on a line of its own).
 */
export const paragraphForDisplay = (chunk: string): string => {
    const text = chunk.replace(/\n+$/, '');
    const lines = text.split('\n');
    if (lines.length < 2) {
        return text;
    }
    const plain = lines.every((line, index) => {
        if (/^\s/.test(line) || LIST_OR_NOTICE_LINE.test(line)) {
            return false;
        }
        return index === lines.length - 1 || line.length >= 40;
    });
    return plain ? lines.join(' ') : text;
};

/** A row of the list holds at most this many lines and this many characters of a licence text. */
export const ROW_LINES = 40;
export const ROW_CHARACTERS = 2000;

/**
 * A very long paragraph (a list of 700 lines, a paragraph of 10,000 characters) is not one row of the list: a
 * text view of that size is slow to make and to draw, and it is not virtual. It is cut into rows at line ends,
 * and a line without line ends at the end of a sentence or at a space. No word is lost.
 */
export const rowsOfParagraph = (text: string): string[] => {
    const pieces: string[] = [];
    text.split('\n').forEach((line) => {
        let rest = line;
        while (rest.length > ROW_CHARACTERS) {
            const window = rest.slice(0, ROW_CHARACTERS);
            let cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('; ')) + 1;
            if (cut < ROW_CHARACTERS / 2) {
                cut = window.lastIndexOf(' ');
            }
            if (cut < 1) {
                cut = ROW_CHARACTERS;
                // not between the two halves of one character (an emoji, a rare letter)
                const before = rest.charCodeAt(cut - 1);
                if (before >= 0xd800 && before <= 0xdbff) {
                    cut -= 1;
                }
            }
            pieces.push(rest.slice(0, cut).trimEnd());
            rest = rest.slice(cut).trimStart();
        }
        pieces.push(rest);
    });

    const rows: string[] = [];
    let current: string[] = [];
    let size = 0;
    pieces.forEach((piece) => {
        if (current.length > 0 && (current.length >= ROW_LINES || size + piece.length > ROW_CHARACTERS)) {
            rows.push(current.join('\n'));
            current = [];
            size = 0;
        }
        current.push(piece);
        size += piece.length + 1;
    });
    if (current.length > 0) {
        rows.push(current.join('\n'));
    }
    return rows;
};

/** The rows of all licence texts of a component, in order. */
export const paragraphsOf = (data: LicensesData, component: LicenseComponent): LicenseParagraph[] => {
    const out: LicenseParagraph[] = [];
    component.t.forEach((textId) => {
        let first = true;
        data.texts[textId].forEach((chunkId) => {
            const text = paragraphForDisplay(data.chunks[chunkId]);
            if (text.trim().length === 0) {
                return;
            }
            rowsOfParagraph(text).forEach((row, part) => {
                out.push({ text: row, first: first && part === 0, more: part > 0 });
            });
            first = false;
        });
    });
    return out;
};

/** The whole licence text with id `textId`, as it is in the licence file. */
export const fullText = (data: LicensesData, textId: string): string => {
    return data.texts[textId].map((chunkId) => data.chunks[chunkId]).join('');
};
