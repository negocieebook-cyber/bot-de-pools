import { PoolData, BotConfig } from '../types/index.js';

export class StrategyFilters {
    constructor(private config: BotConfig) { }

    /**
     * Applies minimum filters to decide if a token is eligible for monitoring/entry.
     * Corresponds to: "Filtros mínimos da estratégia"
     */
    isValidCandidate(pool: PoolData): boolean {
        // 1. TVL Filter
        if (pool.tvl < this.config.minTvl) {
            return false;
        }

        // 2. Volume Filter (5m)
        if (pool.volume5m < this.config.minVolume5m) {
            return false;
        }

        // 3. Mcap Filter (Basic sanity check)
        // If mcap is extremely low (e.g. < 5k), it's likely garbage. 
        // The strategy mentions specific mcap rules for Box 2 (> 2M), 
        // but here we just filter out complete noise.
        if (pool.mcap < this.config.minMcap) {
            return false;
        }

        // 4. "Scam Obvious" / Suspicious Price Action
        // Hard to detect without full history, but we can check if Price is zero or invalid
        if (pool.price <= 0) {
            return false;
        }

        return true;
    }

    /**
     * Special check for Box 2 eligibility based on Mcap.
     * "Se mcap < 2M -> ignorar Box 2 para entrada"
     */
    isEligibleForBox2(pool: PoolData): boolean {
        const TWO_MILLION = 2_000_000;
        return pool.mcap >= TWO_MILLION;
    }
}
