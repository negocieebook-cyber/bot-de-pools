/**
 * Advanced Scoring System Types
 * Implements 4-pillar scoring for Layer 1 token/pool filtering
 */

// ============================================
// PILLAR SCORES
// ============================================

export interface PillarScores {
    trend: number;       // 0-3: Tendência (EMA, HH/HL, força)
    volume: number;      // 0-3: Vol/Volatilidade 
    poolHealth: number;  // 0-3: Saúde do Pool Meteora
    risk: number;        // 0-2: Risco on-chain
    total: number;       // 0-11: Soma total
}

// ============================================
// TREND DATA
// ============================================

export interface TrendData {
    isUp: boolean;           // Tendência de alta estrutural
    isDown: boolean;         // Tendência de baixa estrutural
    isSideways: boolean;     // Consolidação
    breakUp: boolean;        // Rompimento de resistência
    breakDown: boolean;      // 🚨 BOMBA NUCLEAR - força saída imediata
    strength: number;        // 0-100: Força da tendência
    priceVsAvg: number;      // % do preço vs média móvel
    consecutiveHigherLows: number;  // Contagem de HLs
    consecutiveLowerHighs: number;  // Contagem de LHs
}

// ============================================
// VOLUME/VOLATILITY DATA
// ============================================

export interface VolumeData {
    vol24hToTvl: number;     // Ratio volume 24h / TVL
    range7d: number;         // Range de preço 7d em %
    volumeTrend: 'UP' | 'DOWN' | 'STABLE';  // Tendência do volume
    isCollapsing: boolean;   // Volume em colapso
}

// ============================================
// POOL HEALTH DATA
// ============================================

export interface PoolHealthData {
    tvlInRange: boolean;         // TVL está na faixa ideal
    tvlStability: number;        // TVL atual / TVL max 7d
    meteoraVolumeShare: number;  // Volume Meteora / Volume total (approx)
    liquidityDepth: number;      // Profundidade de liquidez
}

// ============================================
// RISK DATA
// ============================================

export interface RiskData {
    mcapOk: boolean;         // Mcap >= mínimo
    ageOk: boolean;          // Token existe há tempo suficiente
    hasRedFlags: boolean;    // Tem sinais de rug
    concentrationRisk: boolean; // Top holders com % muito alto
}

// ============================================
// TIRED COIN (Token Exausto)
// ============================================

export interface TiredCoinData {
    isTired: boolean;            // Token está exausto
    distanceFromATH: number;     // % de distância do ATH 30d
    volumeDivergence: boolean;   // Volume caindo com preço subindo
    consecutiveLowerHighs: number;
    reason: string;
}

// ============================================
// TOKEN SCORE (Resultado final da Camada 1)
// ============================================

export interface TokenScore {
    address: string;
    symbol: string;
    pillars: PillarScores;
    trend: TrendData;
    volume: VolumeData;
    poolHealth: PoolHealthData;
    risk: RiskData;
    tired: TiredCoinData;
    isApproved: boolean;     // Passou no filtro
    approvalReason: string;  // Explicação da decisão
    timestamp: number;
}

// ============================================
// HISTORICAL DATA (Para cálculo de tendência)
// ============================================

export interface HistoricalDataPoint {
    price: number;
    tvl: number;
    volume: number;
    timestamp: number;
}

export interface HistoricalData {
    points: HistoricalDataPoint[];  // Últimos N ciclos
    high7d: number;                 // Maior preço 7d
    low7d: number;                  // Menor preço 7d
    maxTvl7d: number;               // Maior TVL 7d
    ath30d: number;                 // All-time high 30d (do período)
    avgPrice: number;               // Preço médio
    avgVolume: number;              // Volume médio
}

// ============================================
// SCORING CONFIGURATION
// ============================================

export interface ScoringConfig {
    // Score thresholds
    SCORE_MIN: number;           // 7 - Score mínimo para aprovar
    PILAR1_MIN: number;          // 2 - Mínimo pilar tendência
    PILAR2_MIN: number;          // 2 - Mínimo pilar volume

    // Pool health thresholds
    TVL_MIN: number;             // 30000 - TVL mínimo ($)
    TVL_MAX: number;             // 300000 - TVL máximo ($)
    TVL_STABILITY_MIN: number;   // 0.6 - TVL atual >= 60% do max 7d

    // Volume thresholds
    VOLUME_TVL_RATIO_MIN: number;  // 2 - vol_24h >= 2x TVL
    RANGE_7D_MIN: number;          // 0.5 - Range 7d >= 50%

    // Risk thresholds
    MCAP_MIN: number;            // 1000000 - Market cap mínimo ($)
    AGE_MIN_DAYS: number;        // 3 - Idade mínima do token (dias)

    // Tired coin thresholds
    TIRED_ATH_DISTANCE: number;  // 0.3 - P < 70% do ATH = tired
    TIRED_LOWER_HIGHS: number;   // 3 - 3 LHs consecutivos = tired

    // Trend thresholds
    TREND_BREAK_THRESHOLD: number;  // 0.1 - 10% drop = trend break
    HIGHER_LOWS_MIN: number;        // 2 - Mínimo de HLs para uptrend
}

// ============================================
// DEFAULT CONFIG
// ============================================

export const DEFAULT_SCORING_CONFIG: ScoringConfig = {
    SCORE_MIN: 7,
    PILAR1_MIN: 2,
    PILAR2_MIN: 2,

    TVL_MIN: 30000,
    TVL_MAX: 300000,
    TVL_STABILITY_MIN: 0.6,

    VOLUME_TVL_RATIO_MIN: 2,
    RANGE_7D_MIN: 0.5,

    MCAP_MIN: 1000000,
    AGE_MIN_DAYS: 3,

    TIRED_ATH_DISTANCE: 0.3,
    TIRED_LOWER_HIGHS: 3,

    TREND_BREAK_THRESHOLD: 0.1,
    HIGHER_LOWS_MIN: 2,
};
