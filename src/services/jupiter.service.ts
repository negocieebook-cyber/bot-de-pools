import axios from 'axios';
import { TokenData } from '../types/index.js';

// DexScreener response types
interface DexScreenerToken {
    url: string;
    chainId: string;
    tokenAddress: string;
    icon?: string;
    header?: string;
    description?: string;
    links?: { label: string; url: string }[];
}

interface DexScreenerPairSimple {
    chainId: string;
    pairAddress: string;
    baseToken: {
        address: string;
        name: string;
        symbol: string;
    };
    quoteToken: {
        symbol: string;
    };
    priceUsd: string;
    txns: {
        m5: { buys: number; sells: number };
        h1: { buys: number; sells: number };
    };
    volume: {
        m5: number;
        h1: number;
    };
    liquidity: {
        usd: number;
    };
    fdv: number;
}

export class JupiterService {
    // Using DexScreener to discover tokens instead of Jupiter (which has DNS issues)
    private readonly BOOSTED_URL = 'https://api.dexscreener.com/token-boosts/top/v1';
    private readonly PAIRS_URL = 'https://api.dexscreener.com/latest/dex/pairs/solana';

    async getOrganicTokens(): Promise<TokenData[]> {
        try {
            // Strategy 1: Get boosted/trending tokens from DexScreener
            const boostResponse = await axios.get<DexScreenerToken[]>(this.BOOSTED_URL, {
                timeout: 10000
            });

            // Filter for Solana only
            const solanaTokens = boostResponse.data
                .filter(t => t.chainId === 'solana')
                .slice(0, 50); // Limit to top 50

            if (solanaTokens.length > 0) {
                console.log(`✅ DexScreener: ${solanaTokens.length} tokens em alta encontrados`);
                return solanaTokens.map(t => ({
                    address: t.tokenAddress,
                    symbol: 'UNKNOWN',
                    name: t.description || 'Unknown',
                    decimals: 9
                }));
            }

            // Strategy 2: Fallback - get recent pairs
            console.log(`⚠️ Nenhum token boosted. Buscando pares recentes...`);
            return await this.getRecentPairs();

        } catch (error: any) {
            console.warn(`⚠️ DexScreener boost API falhou: ${error.message}`);
            return await this.getRecentPairs();
        }
    }

    private async getRecentPairs(): Promise<TokenData[]> {
        try {
            // Get trending pairs from DexScreener search
            const searchUrl = 'https://api.dexscreener.com/latest/dex/search?q=sol';
            const response = await axios.get<{ pairs: DexScreenerPairSimple[] }>(searchUrl, {
                timeout: 10000
            });

            if (response.data.pairs) {
                const solanaPairs = response.data.pairs
                    .filter(p => p.chainId === 'solana')
                    .slice(0, 50);

                console.log(`✅ DexScreener Search: ${solanaPairs.length} pares encontrados`);

                // Extract unique tokens
                const uniqueTokens = new Map<string, TokenData>();
                for (const pair of solanaPairs) {
                    if (!uniqueTokens.has(pair.baseToken.address)) {
                        uniqueTokens.set(pair.baseToken.address, {
                            address: pair.baseToken.address,
                            symbol: pair.baseToken.symbol,
                            name: pair.baseToken.name,
                            decimals: 9
                        });
                    }
                }

                return Array.from(uniqueTokens.values());
            }

            return [];
        } catch (error: any) {
            console.error(`❌ Falha total ao buscar tokens: ${error.message}`);
            return [];
        }
    }
}
