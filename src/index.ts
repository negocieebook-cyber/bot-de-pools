import 'dotenv/config';
import { JupiterService } from './services/jupiter.service.js';
import { MarketDataService } from './services/market_data.service.js';
import { StrategyFilters } from './core/filters.js';
import { StrategyEngine } from './core/strategy.js';
import { ScoringEngine } from './core/scoring.engine.js';
import { ExitEngine } from './core/exit.engine.js';
import { StateManager } from './core/state.js';
import { TelegramService } from './services/telegram.service.js';
import { BotConfig, ScoringConfig, DEFAULT_SCORING_CONFIG, TokenScore, ExitConfig, DEFAULT_EXIT_CONFIG, PoolData } from './types/index.js';

// ============================================
// CONFIGURATION
// ============================================

const CONFIG: BotConfig = {
    minTvl: 30000,      // $30k min
    minVolume5m: 5000,  // $5k min volume in 5m
    minMcap: 100000     // $100k min mcap
};

// Scoring config - can be customized
const SCORING_CONFIG: Partial<ScoringConfig> = {
    SCORE_MIN: 7,
    PILAR1_MIN: 2,
    PILAR2_MIN: 2,
    TVL_MIN: 30000,
    TVL_MAX: 300000,
    MCAP_MIN: 1000000,
    // Use defaults for rest
};

// Exit module config - can be customized
const EXIT_CONFIG: Partial<ExitConfig> = {
    // Rug detection - 30% drop in price + 40% drop in TVL
    RUG_PRICE_DROP_THRESHOLD: 0.30,
    RUG_TVL_DROP_THRESHOLD: 0.40,
    RUG_TIME_WINDOW_MS: 120000, // 2 minutes

    // Stop loss at 15%
    STOP_LOSS_PERCENT: 0.15,

    // Take profit at 15% gains
    TARGET_FEE_PERCENT: 0.15,

    // Wait up to 5 min for green candle
    GREEN_CANDLE_TIMEOUT_MS: 300000,
};

// ============================================
// CYCLE CONFIGURATION (Differentiated Timeframes)
// ============================================

const CYCLE_INTERVALS = {
    FULL_ANALYSIS: 5 * 60 * 1000,      // 5 minutos - análise completa
    POSITION_MONITOR: 2 * 60 * 1000,   // 2 minutos - apenas posições ativas
};

// ============================================
// MAIN
// ============================================

async function main() {
    console.log('🚀 Orchestrator v3.0 - Ciclos Diferenciados + Notificações Seletivas');

    // Initialize Components
    const jupiter = new JupiterService();
    const marketData = new MarketDataService();
    const filters = new StrategyFilters(CONFIG);
    const scoring = new ScoringEngine(SCORING_CONFIG);
    const engine = new StrategyEngine(filters, scoring);
    const exitEngine = new ExitEngine(EXIT_CONFIG);
    const stateManager = new StateManager();
    const telegram = new TelegramService(process.env.BOT_TOKEN || '', process.env.CHAT_ID || '');

    await stateManager.init();

    // Notify Telegram on start
    await telegram.sendStartupMessage();

    // Track cycle counts
    let fullCycleCount = 0;
    let positionCycleCount = 0;

    // ============================================
    // CICLO COMPLETO (5 minutos) - Análise de todos os tokens
    // ============================================
    const runFullAnalysisCycle = async () => {
        fullCycleCount++;

        console.clear();
        console.log(`
==================================================
🤖 JUPITER POOL ORCHESTRATOR v3.0
   (Ciclos Diferenciados)
==================================================
Status: 🟢 ONLINE
Ciclo Completo: #${fullCycleCount}
Hora: ${new Date().toLocaleTimeString('pt-BR')}
--------------------------------------------------
📊 MODO: ANÁLISE COMPLETA (a cada 5 min)
--------------------------------------------------
`);

        console.log(`📡 Buscando dados (Aguarde...)...`);

        // 1. Fetch Tokens
        const tokens = await jupiter.getOrganicTokens();
        const candidates = tokens.slice(0, 50).map(t => t.address);

        console.log(`🔍 Analisando ${candidates.length} pools candidatas...`);

        // 2. Fetch Market Data
        const pools = await marketData.getMarketData(candidates);

        let validPools = 0;
        let approvedByLayer1 = 0;
        let rejectedByLayer1 = 0;
        let newBoxEntries = 0;
        let boxTransitions = 0;

        for (const pool of pools) {
            // 3. Basic Filter (pre-scoring)
            if (!filters.isValidCandidate(pool)) {
                continue;
            }
            validPools++;

            // 4. Update historical data BEFORE analysis
            const history = await stateManager.updateHistory(
                pool.tokenAddress,
                pool.price,
                pool.tvl,
                pool.volume5m
            );

            // 5. Analyze with 2-Layer architecture
            const currentState = await stateManager.getTokenState(pool.tokenAddress);
            const { state: newState, score, possibleBox, possibleBoxReason } = engine.analyze(pool, currentState, history);

            // Track Layer 1 stats
            if (score.isApproved) {
                approvedByLayer1++;
            } else {
                rejectedByLayer1++;
            }

            // ============================================
            // NOTIFICAÇÕES SELETIVAS - Apenas eventos importantes!
            // ============================================

            const wasOutside = !currentState || currentState.currentBox === 'OUTSIDE';
            const isNowInBox = newState.currentBox !== 'OUTSIDE';
            const boxChanged = currentState?.currentBox !== newState.currentBox;

            // EVENTO: Nova entrada em Box (OUTSIDE → Box 1-6)
            if (wasOutside && isNowInBox && score.isApproved) {
                newBoxEntries++;
                console.log(`🟢 [${pool.symbol}] NOVA ENTRADA: ${newState.currentBox}`);

                await telegram.sendBoxEntrySignal({
                    address: pool.tokenAddress,
                    symbol: pool.symbol || 'TOKEN',
                    price: pool.price,
                    tvl: pool.tvl,
                    volume5m: pool.volume5m,
                    box: newState.currentBox,
                    reason: newState.boxReason || '',
                    score: score,
                    pairUrl: pool.pairUrl,
                });

                // Mark position
                newState.isInPosition = true;
                newState.entryPrice = pool.price;
                newState.entryTime = Date.now();
            }
            // EVENTO: Transição entre Boxes (Box X → Box Y, ambos não-OUTSIDE)
            else if (!wasOutside && boxChanged && isNowInBox && currentState) {
                boxTransitions++;
                console.log(`🔄 [${pool.symbol}] TRANSIÇÃO: ${currentState.currentBox} → ${newState.currentBox}`);

                await telegram.sendBoxTransitionSignal({
                    address: pool.tokenAddress,
                    symbol: pool.symbol || 'TOKEN',
                    price: pool.price,
                    tvl: pool.tvl,
                    volume5m: pool.volume5m,
                    box: newState.currentBox,
                    reason: newState.boxReason || '',
                    score: score,
                    pairUrl: pool.pairUrl,
                }, currentState.currentBox, newState.currentBox);
            }

            // 7. Save State
            await stateManager.saveTokenState(newState);
        }

        console.log(`
--------------------------------------------------
📊 RESUMO DO CICLO COMPLETO #${fullCycleCount}
--------------------------------------------------
Pools Analisadas:    ${validPools} / ${pools.length}
Layer 1 Aprovados:   ${approvedByLayer1} ✅
Layer 1 Rejeitados:  ${rejectedByLayer1} ❌
Novas Entradas:      ${newBoxEntries} 🟢
Transições:          ${boxTransitions} 🔄
--------------------------------------------------
⏰ Próxima análise completa em 5 minutos
👀 Posições ativas verificadas a cada 2 minutos
==================================================
`);

        // Cleanup old history periodically (every 10 full cycles = ~50 min)
        if (fullCycleCount % 10 === 0) {
            await stateManager.cleanupOldHistory();
            console.log('🧹 Histórico antigo limpo');
        }
    };

    // ============================================
    // CICLO DE POSIÇÕES (2 minutos) - Apenas tokens com posição ativa
    // ============================================
    const runPositionMonitorCycle = async () => {
        // Get all states with active positions
        const allStates = await stateManager.getAllStates();
        const activePositions = allStates.filter(s => s.isInPosition);

        if (activePositions.length === 0) {
            // No active positions, skip this cycle silently
            return;
        }

        positionCycleCount++;

        console.log(`
--------------------------------------------------
👀 CICLO POSIÇÕES #${positionCycleCount} (${new Date().toLocaleTimeString('pt-BR')})
   Monitorando ${activePositions.length} posição(ões) ativa(s)
--------------------------------------------------
`);

        // Fetch market data only for active positions
        const addresses = activePositions.map(s => s.address);
        const pools = await marketData.getMarketData(addresses);

        for (const pool of pools) {
            const currentState = await stateManager.getTokenState(pool.tokenAddress);
            if (!currentState || !currentState.isInPosition) continue;

            // Update history
            const history = await stateManager.updateHistory(
                pool.tokenAddress,
                pool.price,
                pool.tvl,
                pool.volume5m
            );

            // Re-analyze
            const { state: newState, score } = engine.analyze(pool, currentState, history);

            // Process exit decision with ExitEngine
            const exitDecision = exitEngine.process(
                pool,
                { ...newState, exitState: currentState.exitState },
                history,
                score
            );

            // Update exit state for persistence
            newState.exitState = exitDecision.newExitState;

            if (exitDecision.shouldExit && exitDecision.signalData) {
                console.log(`🔴 [${pool.symbol}] EXIT: ${exitDecision.signalData.exitType}`);
                await telegram.sendExitSignal(pool, exitDecision.signalData);
                newState.isInPosition = false;
                newState.exitState = undefined; // Reset exit state
            }

            // Check for box transitions while in position
            const boxChanged = currentState.currentBox !== newState.currentBox;
            if (boxChanged && newState.currentBox !== 'OUTSIDE') {
                console.log(`🔄 [${pool.symbol}] TRANSIÇÃO: ${currentState.currentBox} → ${newState.currentBox}`);

                await telegram.sendBoxTransitionSignal({
                    address: pool.tokenAddress,
                    symbol: pool.symbol || 'TOKEN',
                    price: pool.price,
                    tvl: pool.tvl,
                    volume5m: pool.volume5m,
                    box: newState.currentBox,
                    reason: newState.boxReason || '',
                    score: score,
                    pairUrl: pool.pairUrl,
                }, currentState.currentBox, newState.currentBox);
            }

            // Save updated state
            await stateManager.saveTokenState(newState);
        }

        console.log(`   ✅ Posições verificadas - próxima verificação em 2 min`);
    };

    // ============================================
    // SCHEDULE CYCLES
    // ============================================

    // Run full analysis immediately
    await runFullAnalysisCycle();

    // Schedule full analysis every 5 minutes
    setInterval(runFullAnalysisCycle, CYCLE_INTERVALS.FULL_ANALYSIS);

    // Schedule position monitoring every 2 minutes
    setInterval(runPositionMonitorCycle, CYCLE_INTERVALS.POSITION_MONITOR);
}

main().catch(console.error);
