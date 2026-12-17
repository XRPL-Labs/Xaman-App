// A holder row opens its options. Settings opens the sheet of the line.
const openHolderSettings = async (row, { has, tap, until }) => {
    await tap(row);
    const settings = `holder-settings-${row}`;
    await until(() => has(settings), 15000, 'Settings in the options of the holder');
    await tap(settings);
};

module.exports = { openHolderSettings };
