// A holder row opens its options. Settings opens the sheet of the line: the answer is true. A line that only the
// holder set up has no Settings (the account has nothing to change there): the options and the list of holders
// close again, and the answer is false.
const openHolderSettings = async (row, { has, tap, until }) => {
    await tap(row);
    const settings = `holder-settings-${row}`;
    await until(() => has('holder-send-alert'), 15000, 'the options of the holder');
    if (!(await has(settings, 3000))) {
        await tap('holder-cancel');
        await until(async () => !(await has('holder-send-alert', 500)), 10000, 'the options of the holder to close');
        await tap('holders-close');
        await until(async () => !(await has('token-holders-overlay', 500)), 10000, 'the list of holders to close');
        return false;
    }
    await tap(settings);
    return true;
};

module.exports = { openHolderSettings };
