/* eslint-disable max-len */
/**
 * Settings > Open Source Licenses (issue 645): the list has every component of the data file for the platform
 * of the phone, and a tap on an entry shows its copyright lines and its whole licence text.
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';
import { FlatList, Platform } from 'react-native';

import { Navigator } from '@common/helpers/navigator';

import OpenSourceLicensesView from '../OpenSourceLicensesView';
import {
    getLicensesData,
    componentsForPlatform,
    paragraphForDisplay,
    paragraphsOf,
    rowsOfParagraph,
    fullText,
    ROW_LINES,
    ROW_CHARACTERS,
    LicensesData,
} from '../data';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles },
}));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { paddingSml: 15, safeAreaBottomInset: 0, screen: { width: 400, height: 800 } },
    AppFonts: { base: { size: 15, family: 'f', familyBold: 'fb' }, small: { size: 12, family: 'f' } },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { pop: jest.fn() } }));
jest.mock('@common/constants', () => ({
    AppScreens: { Settings: { OpenSourceLicenses: 'app.Settings.OpenSourceLicenses' } },
}));
jest.mock('@components/General', () => {
    const { View: MockView } = jest.requireActual('react-native');
    return { Header: 'Header', Icon: 'Icon', TouchableDebounce: MockView };
});

const data = getLicensesData();

/** all words of a text, without the line ends: the screen may show a paragraph with other line ends */
const words = (text: string) => text.split(/\s+/).filter(Boolean).join(' ');

const mount = (platform: 'ios' | 'android'): ReactTestRenderer => {
    Platform.OS = platform;
    let tree: ReactTestRenderer | undefined;
    act(() => {
        tree = renderer.create(<OpenSourceLicensesView />);
    });
    return tree as ReactTestRenderer;
};

const rowsOf = (tree: ReactTestRenderer): any[] => tree.root.findByType(FlatList).props.data;

/** every row of the list as rendered output, also the rows that the virtual list did not make yet */
const renderRow = (tree: ReactTestRenderer, row: any): ReactTestRenderer => {
    const { renderItem } = tree.root.findByType(FlatList).props;
    let out: ReactTestRenderer | undefined;
    act(() => {
        out = renderer.create(renderItem({ item: row, index: 0 }));
    });
    return out as ReactTestRenderer;
};

const textsOf = (rendered: ReactTestRenderer): string[] =>
    rendered.root
        .findAll((node) => (node.type as any) === 'Text')
        .map((node) => [].concat(node.props.children).join(''));

describe('Open Source Licenses screen', () => {
    const originalOS = Platform.OS;
    afterEach(() => {
        Platform.OS = originalOS;
    });

    it.each(['ios', 'android'] as const)(
        '%s: the list has every component of the data file for that platform',
        (platform) => {
            const expected = componentsForPlatform(data, platform);
            // issue 678: only what the app adds (scope.json), not the React Native base and not the dependencies
            // of dependencies
            expect(expected.length).toBeGreaterThan(20);
            expect(expected.length).toBeLessThan(120);
            // nothing of the other platform, nothing left out
            expect(expected).toEqual(
                data.components.filter((component) => component.p !== (platform === 'ios' ? 'android' : 'ios')),
            );

            const tree = mount(platform);
            const rows = rowsOf(tree);
            expect(rows).toHaveLength(expected.length);
            expect(rows.every((row) => row.type === 'component')).toBe(true);

            // each row shows the name, the version and the licence of its component
            rows.forEach((row, index) => {
                const component = expected[index];
                const shown = textsOf(renderRow(tree, row));
                expect(shown[0]).toBe(component.n);
                expect(shown[1]).toBe(component.v ? `${component.v}  ·  ${component.l}` : component.l);
            });
        },
    );

    it('has a title, a short line, and a way back', () => {
        const tree = mount('ios');
        const header = tree.root.findByType('Header' as any);
        expect(header.props.centerComponent.text).toBe('settings.openSourceLicenses');
        expect(header.props.leftComponent.onPress).toBe(Navigator.pop);
        const list = tree.root.findByType(FlatList);
        expect(textsOf(renderer.create(list.props.ListHeaderComponent()))).toEqual([
            'settings.openSourceLicensesExplain',
        ]);
        expect(tree.root.findByProps({ testID: 'open-source-licenses-screen' })).toBeTruthy();
    });

    it('the first and the last entry can be found by the e2e test', () => {
        const tree = mount('android');
        const rows = rowsOf(tree);
        expect(renderRow(tree, rows[0]).root.findByProps({ testID: 'oss-license-row-0' })).toBeTruthy();
        expect(
            renderRow(tree, rows[rows.length - 1]).root.findByProps({ testID: 'oss-license-row-last' }),
        ).toBeTruthy();
    });

    it('each paragraph of an open text has a test id and its words: the e2e test reads the text, not only its head', () => {
        const tree = mount('ios');
        const components = componentsForPlatform(data, 'ios');
        [0, components.length - 1].forEach((index) => {
            const button = renderRow(
                tree,
                rowsOf(tree).filter((row) => row.type === 'component')[index],
            ).root.findByProps({
                accessibilityRole: 'button',
            });
            act(() => {
                button.props.onPress();
            });
        });
        const paragraphs = rowsOf(tree).filter((row) => row.type === 'paragraph');
        const first = paragraphs.find((row) => row.testID === 'oss-license-paragraph-0-0');
        const last = paragraphs.find((row) => row.testID === 'oss-license-paragraph-last-0');
        // the first row of the first entry is the start of its first text: feature 20 of the e2e suite reads it
        const shown = words(
            String(renderRow(tree, first).root.findByProps({ testID: 'oss-license-paragraph-0-0' }).props.children),
        );
        expect(shown.length).toBeGreaterThan(0);
        expect(words(data.chunks[data.texts[components[0].t[0]][0]]).startsWith(shown)).toBe(true);
        expect(
            String(
                renderRow(tree, last).root.findByProps({ testID: 'oss-license-paragraph-last-0' }).props.children,
            ).trim().length,
        ).toBeGreaterThan(8);
        expect(new Set(paragraphs.map((row) => row.testID)).size).toBe(paragraphs.length);
    });

    it('two copyright lines that are the same do not give two rows with one key', () => {
        const tree = mount('android');
        const components = componentsForPlatform(data, 'android');
        const view = tree.root.findByType(OpenSourceLicensesView).instance;
        const index = components.findIndex((component) => component.c.length > 0);
        components[index] = { ...components[index], c: ['Copyright 2020 Same', 'Copyright 2020 Same'] };
        view.components = components;
        const notice = renderer.create(view.renderNotice(index, true));
        const lines = notice.root.findAll((node) => (node.type as any) === 'Text');
        expect(lines.map((line) => [].concat(line.props.children).join(''))).toEqual([
            ...(components[index].i ? [components[index].i!.join('\n')] : []),
            'Copyright 2020 Same',
            'Copyright 2020 Same',
        ]);
    });

    it.each(['ios', 'android'] as const)(
        '%s: a tap on an entry shows its copyright lines and its whole licence text, a second tap closes it',
        (platform) => {
            const components = componentsForPlatform(data, platform);
            // an entry with copyright lines and a long text, an entry inside a library (Android), the first and the last
            // the entry with the most texts, and of those the one with the most copyright lines (from the data)
            const most = components.reduce(
                (best, component, index) =>
                    component.t.length * 100 + component.c.length >
                    components[best].t.length * 100 + components[best].c.length
                        ? index
                        : best,
                0,
            );
            const picks = new Set([0, components.length - 1, most]);
            // an entry inside a library (issue 645); since issue 678 the list shows none, the format still has them
            const inside = components.findIndex((component) => !!component.i);
            if (inside >= 0) picks.add(inside);

            picks.forEach((index) => {
                expect(index).toBeGreaterThanOrEqual(0);
                const component = components[index];
                const tree = mount(platform);
                const before = rowsOf(tree).length;

                const button = renderRow(tree, rowsOf(tree)[index]).root.findByProps({ accessibilityRole: 'button' });
                act(() => {
                    button.props.onPress();
                });

                const rows = rowsOf(tree);
                const opened = rows.slice(index + 1, index + 1 + (rows.length - before));
                expect(opened[0].type).toBe('notice');
                expect(opened.slice(1).every((row) => row.type === 'paragraph')).toBe(true);
                expect(rows[index + 1 + opened.length]?.type ?? 'component').toBe('component');

                // the notice row: the libraries that hold it and every copyright line
                const notice = textsOf(renderRow(tree, opened[0]));
                expect(notice).toEqual([...(component.i ? [component.i.join('\n')] : []), ...component.c]);

                // the paragraph rows: all words of all licence texts of the component, in order, nothing more
                const shown = opened
                    .slice(1)
                    .map((row) => textsOf(renderRow(tree, row)).join(' '))
                    .join(' ');
                const whole = component.t.map((textIndex) => fullText(data, textIndex)).join(' ');
                expect(words(shown)).toBe(words(whole));
                expect(words(whole).length).toBeGreaterThan(20);

                // the entry says that it is open, and a second tap closes it
                const row = renderRow(tree, rows[index]).root.findByProps({ accessibilityRole: 'button' });
                expect(row.props.accessibilityState).toEqual({ expanded: true });
                act(() => {
                    row.props.onPress();
                });
                expect(rowsOf(tree)).toHaveLength(before);
            });
        },
    );

    it('two entries can be open at the same time, each with its own text', () => {
        const tree = mount('ios');
        const components = componentsForPlatform(data, 'ios');
        const press = (index: number) => {
            const position = rowsOf(tree).findIndex((row) => row.type === 'component' && row.index === index);
            const button = renderRow(tree, rowsOf(tree)[position]).root.findByProps({ accessibilityRole: 'button' });
            act(() => {
                button.props.onPress();
            });
        };
        press(3);
        press(1);
        const rows = rowsOf(tree);
        const expectedCount =
            components.length + 2 + paragraphsOf(data, components[1]).length + paragraphsOf(data, components[3]).length;
        expect(rows).toHaveLength(expectedCount);
        expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
    });
});

describe('the data file', () => {
    it('is read when the screen asks for it, not when the app loads the screen module', () => {
        let loaded = 0;
        jest.isolateModules(() => {
            jest.doMock('../licenses.json', () => {
                loaded += 1;
                return { format: 2, chunks: {}, texts: {}, components: [] };
            });
            // eslint-disable-next-line global-require
            const isolated = require('../data');
            // eslint-disable-next-line global-require
            require('../OpenSourceLicensesView');
            expect(loaded).toBe(0);
            expect(isolated.getLicensesData().components).toEqual([]);
            expect(loaded).toBe(1);
            isolated.getLicensesData();
            expect(loaded).toBe(1);
        });
        jest.dontMock('../licenses.json');
    });
});

describe('the paragraphs of a licence text on the screen', () => {
    it('lets a paragraph of plain sentences flow, with the same words', () => {
        const chunk =
            'Permission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software.\n\n';
        expect(paragraphForDisplay(chunk)).toBe(
            'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software.',
        );
    });

    it('shows a list, a text with spaces in front, a short-line block and a one-line paragraph as they are', () => {
        const list =
            '1. Redistributions of source code must retain the above copyright notice.\n2. Redistributions in binary form must reproduce the above copyright notice.\n';
        expect(paragraphForDisplay(list)).toBe(list.trimEnd());
        const centred =
            '                                 Apache License\n                           Version 2.0, January 2004\n\n';
        expect(paragraphForDisplay(centred)).toBe(centred.trimEnd());
        const names = 'Copyright (c) 2015 Jane Doe\nCopyright (c) 2016 John Roe\n\n';
        expect(paragraphForDisplay(names)).toBe(names.trimEnd());
        // long lines too: every holder stays on a line of its own
        const holders = [
            'Copyright 2005-2025 Colin Percival.  All rights reserved.',
            'Copyright 2011-2025 Tarsnap Backup Inc.  All rights reserved.',
            '(c) 2014 Sean Kelly and other people with a long name.  All rights reserved.',
            '© 2016 One More Holder With A Long Name, Incorporated. All rights reserved.',
        ].join('\n');
        expect(paragraphForDisplay(`${holders}\n\n`)).toBe(holders);
        expect(paragraphForDisplay('MIT License\n\n')).toBe('MIT License');
    });

    it('cuts a very long paragraph into rows of a bounded size, with all its words in order', () => {
        // a table of 700 lines
        const table = Array.from({ length: 700 }, (_, line) => `  ${line}  a line of a long table of names`).join('\n');
        const tableRows = rowsOfParagraph(table);
        expect(tableRows.length).toBeGreaterThanOrEqual(Math.ceil(700 / ROW_LINES));
        expect(tableRows.every((row) => row.split('\n').length <= ROW_LINES && row.length <= ROW_CHARACTERS)).toBe(
            true,
        );
        expect(tableRows.join('\n')).toBe(table);

        // one paragraph of 10,000 characters with no line end
        const prose = Array.from({ length: 400 }, (_, sentence) => `Sentence ${sentence} has some words.`).join(' ');
        const proseRows = rowsOfParagraph(prose);
        expect(proseRows.length).toBeGreaterThan(4);
        expect(proseRows.every((row) => row.length <= ROW_CHARACTERS)).toBe(true);
        expect(proseRows.every((row) => row.endsWith('.'))).toBe(true);
        expect(words(proseRows.join(' '))).toBe(words(prose));

        // a word with no space at all is cut, and nothing of it is lost
        const noSpaces = 'x'.repeat(ROW_CHARACTERS * 2 + 10);
        expect(rowsOfParagraph(noSpaces).join('')).toBe(noSpaces);

        // a cut is never between the two halves of one character
        const faces = '\u{1F600}'.repeat(ROW_CHARACTERS);
        const faceRows = rowsOfParagraph(`x${faces}`);
        expect(faceRows.join('')).toBe(`x${faces}`);
        expect(faceRows.every((row) => !/[\uD800-\uDBFF]$/.test(row) && !/^[\uDC00-\uDFFF]/.test(row))).toBe(true);

        // a paragraph of a common size is one row, as it is
        const common = 'Permission is hereby granted, free of charge, to any person.\nAnd a second line.';
        expect(rowsOfParagraph(common)).toEqual([common]);
    });

    it('no row of a licence text in the data file is larger than the bound', () => {
        let largest = { lines: 0, characters: 0, rows: 0 };
        data.components.forEach((component) => {
            paragraphsOf(data, component).forEach((paragraph) => {
                largest = {
                    lines: Math.max(largest.lines, paragraph.text.split('\n').length),
                    characters: Math.max(largest.characters, paragraph.text.length),
                    rows: largest.rows + 1,
                };
            });
        });
        expect(largest.lines).toBeLessThanOrEqual(ROW_LINES);
        expect(largest.characters).toBeLessThanOrEqual(ROW_CHARACTERS);
        expect(largest.rows).toBeGreaterThan(100);
    });

    it('the next part of a long paragraph goes on with no space above it', () => {
        // a notice of 600 lines in one paragraph (issue 645 had one: Eigen 3, inside a Google library)
        const long = Array.from({ length: 600 }, (_, line) => `Line ${line} of a long notice`).join('\n');
        const longData = {
            format: data.format,
            chunks: { c1: long },
            texts: { t1: ['c1'] },
            components: [{ n: 'Long notice', v: '', l: 'MIT', c: [], t: ['t1'], p: 'both', k: 'vendored' }],
        } as unknown as LicensesData;
        const component = longData.components[0];
        const paragraphs = paragraphsOf(longData, component);
        expect(paragraphs.filter((paragraph) => paragraph.more).length).toBeGreaterThan(10);
        expect(paragraphs[0]).toMatchObject({ first: true, more: false });
        expect(paragraphs.filter((paragraph) => paragraph.first)).toHaveLength(component.t.length);
        expect(paragraphs.map((paragraph) => paragraph.text).join('\n')).toBe(long);
    });

    it('every text of the data file comes back whole from its paragraphs', () => {
        data.components.forEach((component) => {
            const shown = paragraphsOf(data, component)
                .map((paragraph) => paragraph.text)
                .join(' ');
            const whole = component.t.map((textIndex) => fullText(data, textIndex)).join(' ');
            expect([component.n, words(shown)]).toEqual([component.n, words(whole)]);
        });
    });
});
