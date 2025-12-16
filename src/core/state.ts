import { Low } from 'lowdb';
import { JSONFile } from 'lowdb/node';
import { TokenState, HistoricalData, HistoricalDataPoint } from '../types/index.js';
import { ScoringEngine } from './scoring.engine.js';

interface DatabaseSchema {
    tokens: TokenState[];
    history: Record<string, HistoricalData>;
    lastRun: number;
}

export class StateManager {
    private db: Low<DatabaseSchema>;

    constructor(dbPath: string = 'db.json') {
        // Initialize LowDB with a JSON file adapter
        const adapter = new JSONFile<DatabaseSchema>(dbPath);
        // @ts-ignore - LowDB types can be tricky with exact versions, simplistic usage here
        this.db = new Low(adapter, { tokens: [], history: {}, lastRun: 0 });
    }

    async init() {
        await this.db.read();
        this.db.data ||= { tokens: [], history: {}, lastRun: 0 };
        // Ensure history object exists
        if (!this.db.data.history) {
            this.db.data.history = {};
        }
        await this.db.write();
    }

    async getTokenState(address: string): Promise<TokenState | undefined> {
        await this.db.read();
        return this.db.data.tokens.find(t => t.address === address);
    }

    async saveTokenState(state: TokenState): Promise<void> {
        await this.db.read();
        const index = this.db.data.tokens.findIndex(t => t.address === state.address);

        if (index >= 0) {
            this.db.data.tokens[index] = state;
        } else {
            this.db.data.tokens.push(state);
        }
        await this.db.write();
    }

    async getAllStates(): Promise<TokenState[]> {
        await this.db.read();
        return this.db.data.tokens;
    }

    // ============================================
    // HISTORICAL DATA MANAGEMENT
    // ============================================

    async getHistoricalData(address: string): Promise<HistoricalData | undefined> {
        await this.db.read();
        return this.db.data.history[address];
    }

    async saveHistoricalData(address: string, data: HistoricalData): Promise<void> {
        await this.db.read();
        this.db.data.history[address] = data;
        await this.db.write();
    }

    /**
     * Update history with new data point from current cycle
     * This is called every cycle to build up historical data
     */
    async updateHistory(
        address: string,
        price: number,
        tvl: number,
        volume: number
    ): Promise<HistoricalData> {
        await this.db.read();

        const existing = this.db.data.history[address] || ScoringEngine.createEmptyHistory();
        const updated = ScoringEngine.updateHistory(existing, { price, tvl, volume });

        this.db.data.history[address] = updated;
        await this.db.write();

        return updated;
    }

    /**
     * Clean up old history data (tokens not seen in X days)
     */
    async cleanupOldHistory(maxAgeMs: number = 7 * 24 * 60 * 60 * 1000): Promise<void> {
        await this.db.read();

        const now = Date.now();
        const addresses = Object.keys(this.db.data.history);

        for (const addr of addresses) {
            const history = this.db.data.history[addr];
            if (history.points.length > 0) {
                const lastPoint = history.points[history.points.length - 1];
                if (now - lastPoint.timestamp > maxAgeMs) {
                    delete this.db.data.history[addr];
                }
            }
        }

        await this.db.write();
    }
}

