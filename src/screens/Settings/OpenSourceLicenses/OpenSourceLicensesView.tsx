/**
 * Settings > Open Source Licenses (issue 645)
 *
 * One long list of every open source component in this app: name, version, licence. A tap on an entry shows its
 * copyright lines and its full licence text under it; a second tap closes it.
 *
 * The list is virtual: an entry is one row, and each paragraph of an open licence text is a row of its own, so
 * a text of a hundred pages costs no more than a short one. The texts are not translated.
 */
import React, { Component } from 'react';
import { View, Text, FlatList, ListRenderItemInfo, Platform } from 'react-native';

import { Navigator } from '@common/helpers/navigator';
import { AppScreens } from '@common/constants';

import { Header, Icon, TouchableDebounce } from '@components/General';

import Localize from '@locale';

import { LicenseComponent, LicensesData, getLicensesData, componentsForPlatform, paragraphsOf } from './data';

import styles from './styles';

/* types ==================================================================== */
export interface Props {}

export interface State {
    expanded: { [index: number]: boolean };
}

type Row =
    | { type: 'component'; key: string; index: number }
    | { type: 'notice'; key: string; index: number; last: boolean }
    | { type: 'paragraph'; key: string; testID: string; text: string; first: boolean; more: boolean; last: boolean };

/* Component ==================================================================== */
class OpenSourceLicensesView extends Component<Props, State> {
    static screenName = AppScreens.Settings.OpenSourceLicenses;

    private readonly data: LicensesData;
    private readonly components: LicenseComponent[];

    static options() {
        return {
            bottomTabs: { visible: false },
        };
    }

    constructor(props: Props) {
        super(props);

        this.data = getLicensesData();
        this.components = componentsForPlatform(this.data);

        this.state = {
            expanded: {},
        };
    }

    onRowPress = (index: number) => {
        this.setState(({ expanded }) => ({ expanded: { ...expanded, [index]: !expanded[index] } }));
    };

    /** The part of a test id that names an entry: its place in the list, and `last` for the last entry. */
    idOf = (index: number) => (index === this.components.length - 1 ? 'last' : `${index}`);

    /** The rows of the list: every component, and under an open component its notice and its paragraphs. */
    getRows = (): Row[] => {
        const { expanded } = this.state;

        const rows: Row[] = [];
        this.components.forEach((component, index) => {
            rows.push({ type: 'component', key: `c${index}`, index });
            if (!expanded[index]) {
                return;
            }
            const paragraphs = paragraphsOf(this.data, component);
            rows.push({ type: 'notice', key: `n${index}`, index, last: paragraphs.length === 0 });
            paragraphs.forEach((paragraph, position) => {
                rows.push({
                    type: 'paragraph',
                    key: `p${index}-${position}`,
                    testID: `oss-license-paragraph-${this.idOf(index)}-${position}`,
                    text: paragraph.text,
                    first: paragraph.first,
                    more: paragraph.more,
                    last: position === paragraphs.length - 1,
                });
            });
        });
        return rows;
    };

    renderComponent = (index: number) => {
        const { expanded } = this.state;
        const component = this.components[index];
        const details = component.v ? `${component.v}  ·  ${component.l}` : component.l;

        return (
            <TouchableDebounce
                testID={`oss-license-row-${this.idOf(index)}`}
                accessibilityRole="button"
                accessibilityState={{ expanded: !!expanded[index] }}
                onPress={() => {
                    this.onRowPress(index);
                }}
            >
                <View style={styles.row}>
                    <View style={styles.rowTexts}>
                        <Text style={styles.name}>{component.n}</Text>
                        <Text style={styles.details}>{details}</Text>
                    </View>
                    <Icon
                        size={18}
                        name={expanded[index] ? 'IconChevronUp' : 'IconChevronDown'}
                        style={styles.chevron}
                    />
                </View>
            </TouchableDebounce>
        );
    };

    /** The head of an open entry: the library that holds the component, and its copyright lines. */
    renderNotice = (index: number, last: boolean) => {
        const component = this.components[index];

        return (
            <View
                testID={`oss-license-text-${this.idOf(index)}`}
                style={[styles.block, styles.blockFirst, last && styles.blockLast]}
            >
                {!!component.i && <Text style={styles.paragraph}>{component.i.join('\n')}</Text>}
                {component.c.map((line, position) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <Text key={`${position}-${line}`} style={styles.copyright}>
                        {line}
                    </Text>
                ))}
            </View>
        );
    };

    /**
     * One row of an open licence text. Every row has the colour of the card of its own. At a screen density that
     * is not a whole number the rows do not meet on a whole pixel, and a line of the screen colour shows between
     * two rows: the seam goes one point up over the row above and closes it.
     */
    renderParagraph = (testID: string, text: string, first: boolean, more: boolean, last: boolean) => {
        return (
            <View style={[styles.block, more && styles.blockMore, last && styles.blockLast]}>
                <View style={styles.seam} />
                {first && <View style={styles.textStart} />}
                <Text testID={testID} style={styles.paragraph}>
                    {text}
                </Text>
            </View>
        );
    };

    renderItem = ({ item }: ListRenderItemInfo<Row>) => {
        switch (item.type) {
            case 'component':
                return this.renderComponent(item.index);
            case 'notice':
                return this.renderNotice(item.index, item.last);
            default:
                return this.renderParagraph(item.testID, item.text, item.first, item.more, item.last);
        }
    };

    renderHeader = () => {
        return <Text style={styles.intro}>{Localize.t('settings.openSourceLicensesExplain')}</Text>;
    };

    keyExtractor = (item: Row) => item.key;

    render() {
        return (
            <View testID="open-source-licenses-screen" style={styles.container}>
                <Header
                    centerComponent={{
                        text: Localize.t('settings.openSourceLicenses'),
                        textStyle: styles.headerTitle,
                    }}
                    leftComponent={{
                        testID: 'back-button',
                        icon: 'IconChevronLeft',
                        onPress: Navigator.pop,
                    }}
                />
                <FlatList
                    testID="oss-licenses-list"
                    data={this.getRows()}
                    renderItem={this.renderItem}
                    keyExtractor={this.keyExtractor}
                    ListHeaderComponent={this.renderHeader}
                    contentContainerStyle={styles.listContent}
                    initialNumToRender={16}
                    maxToRenderPerBatch={24}
                    windowSize={11}
                    removeClippedSubviews={Platform.OS === 'android'}
                />
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default OpenSourceLicensesView;
