// Re-export scoring types for central access
export {
    PillarScores,
    TrendData,
    VolumeData,
    PoolHealthData,
    RiskData,
    TiredCoinData,
    TokenScore,
    HistoricalData,
    HistoricalDataPoint,
    ScoringConfig,
    DEFAULT_SCORING_CONFIG,
} from '../core/scoring.types.js';

// Import and re-export exit module types
import type { ExitModuleState as _ExitModuleState } from '../core/exit.types.js';
export type ExitModuleStateType = _ExitModuleState;

export {
    ExitMode,
    ExitType,
    ExitUrgency,
    ExitModuleState,
    ExitSignalData,
    ExitDecision,
    ExitConfig,
    DEFAULT_EXIT_CONFIG,
    SupertrendData,
    ExitFibonacci,
    RugDetection,
} from '../core/exit.types.js';


export interface TokenData {
    address: string;
    symbol: string;
    name: string;
    decimals: number;
    tags?: string[];
}

export interface PoolData {
    tokenAddress: string;
    symbol: string;
    name: string;
    price: number;
    tvl: number;
    volume5m: number;
    volume1h?: number;
    mcap: number;
    pairAddress?: string;
    pairUrl?: string;
    liquidity?: {
        usd: number;
        base: number;
        quote: number;
    };
}

export type BoxType = 'OUTSIDE' | 'BOX_1' | 'BOX_2' | 'BOX_3' | 'BOX_4' | 'BOX_5' | 'BOX_6';

export interface TokenState {
    address: string;
    symbol: string;
    currentBox: BoxType;
    lastBox: BoxType;
    boxReason: string; // Explanation of why this box was chosen
    pMax: number;
    pMin: number;
    isInPosition: boolean; // "Posição Lógica"
    entryPrice?: number;
    entryTime?: number;
    lastUpdate: number;
    trend: 'UP' | 'DOWN' | 'SIDEWAYS';

    // Exit Module State - persistido entre ciclos
    exitState?: _ExitModuleState;
}

export interface BotConfig {
    minTvl: number;
    minVolume5m: number;
    minMcap: number;
}
