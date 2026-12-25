import React, { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { Clipboard } from '@common/helpers/clipboard';
import { Images } from '@common/helpers/images';
import { Toast } from '@common/helpers/interface';
import { Avatar, TouchableDebounce } from '@components/General';
import { getPalette } from '@components/Modules/TransactionProgress/Fingerprint';
import Localize from '@locale';
import StyleService from '@services/StyleService';
import Colors from '@theme/colors';
import Fonts from '@theme/fonts';

const styles = StyleSheet.create({
    block: { paddingTop: 18 },
    label: { fontFamily: Fonts.base.family, fontSize: 15 },
    value: { fontFamily: Fonts.base.familyBold, fontSize: 18, flexShrink: 1 },
    mono: { fontFamily: Fonts.base.familyMono, fontSize: 16, marginTop: 5, writingDirection: 'ltr' },
    code: { fontFamily: Fonts.base.familyMonoBold, fontSize: 17, marginTop: 5 },
    message: { fontFamily: Fonts.base.family, fontSize: 17, marginTop: 8 },
    row: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        // a row that can wrap puts its line at the top without this: the text was not in the middle of the row
        alignContent: 'center',
        minHeight: 54,
        gap: 8,
        paddingVertical: 10,
    },
    rule: { borderTopWidth: StyleSheet.hairlineWidth },
    app: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingTop: 18 },
    action: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        minHeight: 46,
        marginTop: 6,
        alignSelf: 'flex-start',
    },
    actionLabel: { fontSize: 16, flexShrink: 1, fontFamily: Fonts.base.familyBold },
    icon: { width: 18, height: 18 },
});

const colors = () => getPalette(StyleService.getCurrentTheme());
/** The colour of the lines between the parts of a result: the same for each line. */
export const lineColor = () => (StyleService.getCurrentTheme() === 'light' ? Colors.silver : Colors.grey);

type ActionProps = {
    label: string;
    onPress: () => void;
    icon: 'copy' | 'add' | 'details';
    expanded?: boolean;
};

const Action = ({ label, onPress, icon, expanded }: ActionProps) => {
    const source =
        icon === 'copy'
            ? Images.IconCopy
            : icon === 'add'
              ? require('./assets/add.png')
              : expanded
                ? Images.IconChevronUp
                : Images.IconChevronDown;
    const color = colors().ink;
    return (
        <TouchableDebounce
            style={styles.action}
            onPress={onPress}
            accessibilityState={icon === 'details' ? { expanded } : undefined}
        >
            <Image source={source} style={[styles.icon, { tintColor: color }]} />
            <Text style={[styles.actionLabel, { color }]}>{label}</Text>
        </TouchableDebounce>
    );
};

const Copy = ({ value, hash }: { value: string; hash?: boolean }) => {
    return (
        <Action
            icon="copy"
            label={Localize.t('global.copy')}
            onPress={() => {
                Clipboard.setString(value);
                Toast(Localize.t(hash ? 'send.txIdCopiedToClipboard' : 'send.resultCopiedToClipboard'));
            }}
        />
    );
};

export const TransactionID = ({ hash }: { hash: string }) => {
    const { primary, secondary } = colors();
    return (
        <View style={styles.block}>
            <Text style={[styles.label, { color: secondary }]}>{Localize.t('send.transactionID')}</Text>
            <Text style={[styles.mono, { color: primary }]}>{hash}</Text>
            <Copy value={hash} hash />
        </View>
    );
};

export const ResultMessage = ({ code, message, copy }: { code?: string; message?: string; copy?: boolean }) => {
    const { primary, secondary } = colors();
    return (
        <View style={styles.block}>
            <Text style={[styles.label, { color: secondary }]}>{Localize.t('global.code')}</Text>
            <Text style={[styles.code, { color: primary }]}>{code || '-'}</Text>
            {!!message && <Text style={[styles.message, { color: primary }]}>{message}</Text>}
            {copy && !!message && <Copy value={message} />}
        </View>
    );
};

export const Guidance = ({ queued }: { queued: boolean }) => {
    const [expanded, setExpanded] = useState(false);
    const color = colors().primary;
    return (
        <View style={styles.block}>
            <Text style={[styles.message, { color }]}>
                {Localize.t('send.checkEventsBeforeRetry', { events: Localize.t('global.events') })}
            </Text>
            <Action
                icon="details"
                label={Localize.t('global.details')}
                expanded={expanded}
                onPress={() => setExpanded(!expanded)}
            />
            {expanded && (
                <Text style={[styles.message, { color }]}>
                    {Localize.t(queued ? 'send.txResultQueuedLongExplain' : 'send.verificationFailedDescription')}
                </Text>
            )}
        </View>
    );
};

export const TransactionSummary = ({ label, network }: { label?: string; network: string }) => {
    const { primary, secondary } = colors();
    return (
        <>
            {!!label && (
                <View style={styles.row}>
                    <Text style={[styles.label, { color: secondary }]}>{Localize.t('events.transactionType')}</Text>
                    <Text style={[styles.value, { color: primary }]}>{label}</Text>
                </View>
            )}
            <View style={[styles.row, !!label && styles.rule, { borderColor: lineColor() }]}>
                <Text style={[styles.label, { color: secondary }]}>{Localize.t('global.network')}</Text>
                <Text style={[styles.value, { color: primary }]}>{network}</Text>
            </View>
        </>
    );
};

export const Application = ({ uri, name }: { uri: string; name: string }) => {
    return (
        <View style={styles.app}>
            <Avatar size={48} border source={{ uri }} />
            <Text style={[styles.value, { color: colors().primary }]}>{name}</Text>
        </View>
    );
};

type RecipientProps = {
    name?: string;
    address: string;
    tag: string;
    onAdd?: () => void;
};

export const Recipient = ({ name, address, tag, onAdd }: RecipientProps) => {
    const { primary, secondary } = colors();
    return (
        <View style={styles.block}>
            <Text style={[styles.label, { color: secondary }]}>{Localize.t('global.recipient')}</Text>
            {!!name && <Text style={[styles.value, { color: primary }]}>{name}</Text>}
            <Text style={[styles.mono, { color: primary }]}>{address}</Text>
            {!!tag && (
                <Text style={[styles.message, { color: primary }]}>
                    {Localize.t('global.destinationTag')} · {tag}
                </Text>
            )}
            {!!onAdd && <Action icon="add" label={Localize.t('send.addToContacts')} onPress={onAdd} />}
        </View>
    );
};
