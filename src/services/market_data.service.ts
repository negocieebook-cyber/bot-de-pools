import axios from 'axios';
import { PoolData } from '../types/index.js';

interface DexScreenerPair {
    chainId: string;
    dexId: string;
    url: string;
    pairAddress: string;
    baseToken: {
        address: string;
        name: string;
        symbol: string;
    };
    priceUsd: string;
    liquidity?: {
        usd: number;
        base: number;
        quote: number;
    };
    volume?: {
        m5: number;
        h1: number;
        h6: number;
        h24: number;
    };
    fdv?: number; // Fully Diluted Valuation (~ Market Cap for full supply)
    marketCap?: number; // Sometimes provided directly
}

interface DexScreenerResponse {
    schemaVersion: string;
    pairs: DexScreenerPair[];
}

export class MarketDataService {
    private readonly BASE_URL = 'https://api.dexscreener.com/latest/dex/tokens';

    async getMarketData(tokenAddresses: string[]): Promise<PoolData[]> {
        if (tokenAddresses.length === 0) return [];

        const chunks = this.chunkArray(tokenAddresses, 30); // DexScreener allows up to 30 addresses
        const results: PoolData[] = [];

        for (const chunk of chunks) {
            try {
                const ids = chunk.join(',');
                const url = `${this.BASE_URL}/${ids}`;
                const response = await axios.get<DexScreenerResponse>(url);

                if (response.data.pairs) {
                    // For each token, pick the best pair (usually highest liquidity SOL pair)
                    // DexScreener returns all pairs for the token. We need to group by token and pick best.

                    const bestPairs = this.processPairs(response.data.pairs, chunk);
                    results.push(...bestPairs);
                }
            } catch (error) {
                console.error('Error fetching market data chunk:', error);
            }
        }
        return results;
    }

    private processPairs(pairs: DexScreenerPair[], requestedTokens: string[]): PoolData[] {
        // Map token address -> Best Pair
        const tokenBestPair = new Map<string, DexScreenerPair>();

        for (const pair of pairs) {
            if (pair.chainId !== 'solana') continue; // Filter for Solana only

            const tokenAddr = pair.baseToken.address;
            if (!requestedTokens.includes(tokenAddr)) continue; // Should match one of requested

            const existing = tokenBestPair.get(tokenAddr);
            const currentLiq = pair.liquidity?.usd || 0;
            const existingLiq = existing?.liquidity?.usd || 0;

            if (!existing || currentLiq > existingLiq) {
                tokenBestPair.set(tokenAddr, pair);
            }
        }

        // Convert to PoolData
        return Array.from(tokenBestPair.values()).map(pair => ({
            tokenAddress: pair.baseToken.address,
            symbol: pair.baseToken.symbol || 'UNKNOWN',
            name: pair.baseToken.name || 'Unknown Token',
            price: parseFloat(pair.priceUsd || '0'),
            tvl: pair.liquidity?.usd || 0,
            volume5m: pair.volume?.m5 || 0,
            volume1h: pair.volume?.h1 || 0,
            mcap: pair.marketCap || pair.fdv || 0,
            pairAddress: pair.pairAddress,
            pairUrl: pair.url || `https://dexscreener.com/solana/${pair.pairAddress}`,
            liquidity: pair.liquidity
        }));
    }

    private chunkArray<T>(array: T[], size: number): T[][] {
        const result: T[][] = [];
        for (let i = 0; i < array.length; i += size) {
            result.push(array.slice(i, i + size));
        }
        return result;
    }
}
