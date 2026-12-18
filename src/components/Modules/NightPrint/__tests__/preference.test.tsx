import fs from 'fs';
import os from 'os';
import path from 'path';
import React from 'react';
import { StyleSheet, Switch as NativeSwitch, Text, View } from 'react-native';
import Realm from 'realm';
import renderer, { act } from 'react-test-renderer';

import { Switch, TouchableDebounce } from '@components/General';
import AccountPicker from '@components/Modules/AccountPicker/AccountPicker';
import StyleService from '@services/StyleService';
import * as palette from '../printPalette';
import samples from './fixtures/pointSamples.json';
import Localize from '@locale';
import GeneralSettingsView from '@screens/Settings/General/GeneralSettingsView';
import { SettingsSection } from '@screens/Settings/SettingsSection';
import { UserInteractionModel } from '@store/models';
import { InteractionTypes } from '@store/models/objects/userInteraction';
import { CoreRepository, UserInteractionRepository } from '@store/repositories';
import { accountIconsEnabled, setAccountIconsEnabled, subscribeAccountIcons } from '../preference';

jest.mock('@common/helpers/navigator', () => ({ Navigator: { pop: jest.fn() } }));

let directory: string;
let realm: Realm;
const previous = UserInteractionRepository.realm;
const open = () => {
    realm = new Realm({ path: path.join(directory, 'icons.realm'), schema: [UserInteractionModel] });
    UserInteractionRepository.initialize(realm);
};
beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xaman-icon-settings-'));
    open();
});
afterEach(() => {
    StyleService.setTheme('light');
    jest.restoreAllMocks();
    UserInteractionRepository.realm = previous;
    if (!realm.isClosed) realm.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

it('defaults to on without writing or querying again for every card', () => {
    const lookup = jest.spyOn(UserInteractionRepository, 'findOne');
    for (let i = 0; i < 100; i++) expect(accountIconsEnabled()).toBe(true);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(UserInteractionRepository.count()).toBe(0);
});

it('persists an explicit off across a restart and forgets it on an in-place reset', () => {
    setAccountIconsEnabled(false);
    realm.close();
    expect(accountIconsEnabled()).toBe(true);
    open();
    expect(accountIconsEnabled()).toBe(false);
    realm.write(() => realm.deleteAll());
    expect(accountIconsEnabled()).toBe(true);
});

it('notifies active subscribers only after the new value is stored', () => {
    const changed = jest.fn(() => UserInteractionRepository.getInteractionValue(
        InteractionTypes.APPEARANCE, 'iconsInAccountSwitcher',
    ));
    const unsubscribe = subscribeAccountIcons(changed);
    setAccountIconsEnabled(false);
    setAccountIconsEnabled(false);
    setAccountIconsEnabled(true);
    unsubscribe();
    setAccountIconsEnabled(false);
    expect(changed.mock.results.map(result => result.value)).toEqual([false, true]);
});

it('gives the default and no error when the lookup fails, and keeps a choice for the session', () => {
    jest.spyOn(UserInteractionRepository, 'findOne').mockImplementation(() => { throw new Error('two records'); });
    expect(accountIconsEnabled()).toBe(true);
    expect(() => setAccountIconsEnabled(false)).not.toThrow();
    expect(accountIconsEnabled()).toBe(false);
    expect(accountIconsEnabled()).toBe(false);
});

it('keeps the choice of the user while storage does the write a moment later', () => {
    const value = () => UserInteractionRepository.getInteractionValue(
        InteractionTypes.APPEARANCE, 'iconsInAccountSwitcher',
    );
    jest.useFakeTimers();
    try {
        setAccountIconsEnabled(false);
        realm.beginTransaction();
        const changed = jest.fn(() => accountIconsEnabled());
        const unsubscribe = subscribeAccountIcons(changed);
        setAccountIconsEnabled(true);
        unsubscribe();
        // the write waits for the open transaction: the stored value is still the old one
        expect(value()).toBe(false);
        expect(changed.mock.results.map(result => result.value)).toEqual([true]);
        expect(accountIconsEnabled()).toBe(true);
        realm.commitTransaction();
        jest.advanceTimersByTime(60);
        expect(value()).toBe(true);
        expect(accountIconsEnabled()).toBe(true);
        // from here the stored value counts again: a reset in place gives the default
        setAccountIconsEnabled(false);
        realm.write(() => realm.deleteAll());
        expect(accountIconsEnabled()).toBe(true);
    } finally {
        jest.useRealTimers();
    }
});

it('places the accessible switch last in Theme and updates its value without a restart', () => {
    jest.spyOn(CoreRepository, 'getSettings').mockReturnValue({
        accountWorthInfo: '', language: Localize.getLocales()[0].code, theme: 'light',
    } as any);
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<GeneralSettingsView />); });
    try {
        const theme = tree.root.findAllByType(SettingsSection).find(s => s.props.title === Localize.t('global.theme'))!;
        const control = theme.findAllByType(Switch).at(-1)!;
        expect(control.props).toMatchObject({
            testID: 'icons-in-account-switcher',
            accessibilityLabel: Localize.t('settings.iconsInAccountSwitcher'),
            checked: true,
        });
        const native = control.findByType(NativeSwitch);
        expect(native.props).toMatchObject({
            testID: 'icons-in-account-switcher', accessibilityLabel: Localize.t('settings.iconsInAccountSwitcher'),
            value: true,
        });
        act(() => native.props.onValueChange(false));
        expect(native.props.value).toBe(false);
        expect(control.props.checked).toBe(false);
        expect(accountIconsEnabled()).toBe(false);
    } finally {
        act(() => tree.unmount());
    }
});

it('keeps the mounted signing control, ID and address when toggling icons or changing the theme', () => {
    const print = palette.accountPrint(samples.pink);
    const cached = jest.spyOn(palette, 'cachedAccountPrint').mockReturnValue(print);
    const request = jest.spyOn(palette, 'getAccountPrint');
    const first = { address: 'rSender', label: 'Sender' };
    const accounts = [first, { address: 'rOther' }];
    const picker = () => <AccountPicker nightPrint="sign" accounts={accounts} selectedItem={first} />;
    setAccountIconsEnabled(false);
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(picker()); });
    try {
        const control = tree.root.findByType(TouchableDebounce);
        const address = () => control.findAllByType(Text).find(t => t.props.children === first.address)!;
        const background = () => StyleSheet.flatten(control.findAllByType(View)
            .find(v => v.props.pointerEvents === 'none')!.props.style).backgroundColor;
        expect(control.props).toMatchObject({
            testID: 'account-picker', accessibilityState: { disabled: false, expanded: false },
        });
        expect(StyleSheet.flatten(control.props.style).height).toBe(40);
        expect(control.findAllByProps({ testID: 'account-picker-selected-rSender' }).length).toBeGreaterThan(0);
        expect(background()).toBe(StyleService.value('$tint'));
        StyleService.setTheme('royal');
        act(() => tree.update(picker()));
        expect(background()).toBe(StyleService.value('$tint'));
        expect(StyleSheet.flatten(address().props.style).color).toBe(StyleService.value('$textSecondary'));
        expect(request).not.toHaveBeenCalled();
        expect(cached).not.toHaveBeenCalled();
        act(() => setAccountIconsEnabled(true));
        expect(background()).toBe(palette.printBackground(palette.themedPrint(print!, 'royal')));
        expect(StyleSheet.flatten(address().props.style).color).toBe(StyleService.value('$textPrimary'));
        act(() => setAccountIconsEnabled(false));
        expect(tree.root.findByType(TouchableDebounce)).toBe(control);
        expect(background()).toBe(StyleService.value('$tint'));
        expect(address()).toBeDefined();
    } finally {
        act(() => tree.unmount());
    }
});
