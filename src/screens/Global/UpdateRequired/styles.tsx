import StyleService from '@services/StyleService';

import { AppSizes } from '@theme';

/* Styles ==================================================================== */
const styles = StyleService.create({
    backgroundImageStyle: {
        position: 'absolute', // this + 0000 needed for fold / square screen
        left: 0,
        top: 0,
        bottom: 0,
        right: 0,
    },
    logo: {
        width: AppSizes.screen.width * 0.4,
        height: AppSizes.screen.height * 0.12,
        resizeMode: 'contain',
    },
    statusContainer: {
        minHeight: AppSizes.screen.height * 0.12,
        justifyContent: 'center',
    },
    versionText: {
        color: '$grey',
    },
});

export default styles;
