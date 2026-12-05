/* eslint-disable class-methods-use-this */

class NetworkService {
    public network = {
        baseReserve: 10,
        ownerReserve: 2,
        isFeatureEnabled: jest.fn(),
        definitions: {},
        nativeAsset: {
            asset: 'XRP',
            icon: 'icon_uri',
            iconSquare: 'icon_square_uri',
        },
    };

    static ORIGIN = '/xaman/0.0.01/ios';
    private userId = 'MOCK_USER_ID';

    public getNativeAsset() {
        return 'XRP';
    }

    public getNativeAssetIcons() {
        return {
            currency: this.network.nativeAsset.icon,
            asset: this.network.nativeAsset.iconSquare,
        };
    }

    public getNetworkId() {
        return 0;
    }

    public getNetworkReserve() {
        return {
            BaseReserve: 10,
            OwnerReserve: 2,
        };
    }

    public getNetworkDefinitions(): any {
        return undefined;
    }

    public getRawNetworkDefinitions(): any {
        return this.network.definitions;
    }

    public updateNetworkDefinitions = jest.fn().mockResolvedValue(undefined);

    public hasRejectedDefinitions() {
        return false;
    }

    // the ledger data of the node is fresh in tests that do not make it old (issue 571)
    public isLedgerFresh() {
        return true;
    }

    public whenLedgerFresh() {
        return Promise.resolve();
    }

    public keepConnectionFor<T>(request: Promise<T>) {
        return request;
    }

    public getNetwork(): any {
        return this.network;
    }

    public getConnectedEndpoint() {
        return this.network?.defaultNode?.endpoint || '';
    }

    public getConnectionDetails() {
        return {
            networkKey: this.network?.key,
            networkId: this.network?.networkId,
            node: this.getConnectedEndpoint(),
            type: this.network?.type,
        };
    }

    public on() {
        return this;
    }

    public off() {
        return this;
    }
}

export default new NetworkService();
