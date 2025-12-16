import { Telegraf } from 'telegraf';
import { TokenState, PoolData, TokenScore, ExitSignalData, ExitType, ExitUrgency } from '../types/index.js';

interface MonitoredToken {
    address: string;
    symbol: string;
    price: number;
    tvl: number;
    volume5m: number;
    box: string;
    reason: string;
    score?: TokenScore;
    possibleBox?: string;
    possibleBoxReason?: string;
    pairUrl?: string;
}

export class TelegramService {
    private bot: Telegraf;
    private chatId: string;

    constructor(token: string, chatId: string) {
        this.bot = new Telegraf(token);
        this.chatId = chatId;
    }

    async sendEntrySignal(pool: PoolData, box: string, strategyDetail: string) {
        const message = `
🟢 *ENTRADA DETECTADA*
Token: ${pool.tokenAddress}
Box: ${box}
Preço: $${pool.price}
TVL: $${this.formatNumber(pool.tvl)}
Vol (5m): $${this.formatNumber(pool.volume5m)}

Setup: ${strategyDetail}
Hora: ${new Date().toISOString()}
        `;
        await this.sendMessage(message);
    }

    /**
     * Send notification when token ENTERS a Box (OUTSIDE → Box 1-6)
     * This is the main entry notification!
     */
    async sendBoxEntrySignal(token: MonitoredToken) {
        const safeSymbol = this.escapeHtml(token.symbol);
        const score = token.score;

        const boxEmoji = this.getBoxEmoji(token.box);
        const scoreStr = score
            ? `[${score.pillars.total}/11 | T${score.pillars.trend} V${score.pillars.volume} P${score.pillars.poolHealth} R${score.pillars.risk}]`
            : '';

        let message = `🟢 <b>ENTRADA EM BOX - ${safeSymbol}</b>\n\n`;

        message += `📍 CA: <code>${token.address}</code>\n`;
        if (token.pairUrl) {
            message += `🔗 <a href="${token.pairUrl}">Ver no DexScreener</a>\n\n`;
        }

        message += `━━━━━━━━━━━━━━━━━━━━\n`;
        message += `${boxEmoji} <b>${token.box}</b>\n`;
        message += `${this.escapeHtml(token.reason)}\n`;
        message += `━━━━━━━━━━━━━━━━━━━━\n\n`;

        message += `💰 Preço: $${token.price.toFixed(8)}\n`;
        message += `💧 TVL: $${this.formatNumber(token.tvl)} | Vol 5m: $${this.formatNumber(token.volume5m)}\n`;
        message += `📊 Score: ${scoreStr}\n\n`;

        message += `⏰ ${new Date().toLocaleTimeString('pt-BR')}`;

        await this.sendMessage(message);
    }

    /**
     * Send notification when token TRANSITIONS between Boxes (Box X → Box Y)
     */
    async sendBoxTransitionSignal(token: MonitoredToken, oldBox: string, newBox: string) {
        const safeSymbol = this.escapeHtml(token.symbol);
        const score = token.score;

        const oldBoxEmoji = this.getBoxEmoji(oldBox);
        const newBoxEmoji = this.getBoxEmoji(newBox);

        let message = `🔄 <b>TRANSIÇÃO - ${safeSymbol}</b>\n\n`;

        message += `📍 CA: <code>${token.address}</code>\n`;
        if (token.pairUrl) {
            message += `🔗 <a href="${token.pairUrl}">Ver no DexScreener</a>\n\n`;
        }

        message += `━━━━━━━━━━━━━━━━━━━━\n`;
        message += `${oldBoxEmoji} ${oldBox} → ${newBoxEmoji} ${newBox}\n`;
        message += `${this.escapeHtml(token.reason)}\n`;
        message += `━━━━━━━━━━━━━━━━━━━━\n\n`;

        message += `💰 Preço: $${token.price.toFixed(8)}\n`;
        message += `💧 TVL: $${this.formatNumber(token.tvl)} | Vol 5m: $${this.formatNumber(token.volume5m)}\n\n`;

        message += `⏰ ${new Date().toLocaleTimeString('pt-BR')}`;

        await this.sendMessage(message);
    }

    private getBoxEmoji(box: string): string {
        const emojis: Record<string, string> = {
            'BOX_1': '🔥',
            'BOX_2': '✅',
            'BOX_3': '✅',
            'BOX_4': '📈',
            'BOX_5': '⚠️',
            'BOX_6': '💀',
            'OUTSIDE': '⏳',
        };
        return emojis[box] || '📦';
    }

    async sendExitSignal(pool: PoolData, exitData: ExitSignalData) {
        const safeSymbol = this.escapeHtml(pool.symbol || 'TOKEN');
        const safeName = this.escapeHtml(pool.name || 'Unknown');

        // Emoji baseado no tipo de saída
        const typeEmoji = this.getExitTypeEmoji(exitData.exitType);
        const urgencyIcon = exitData.urgency === ExitUrgency.EMERGENCY ? '🚨🚨🚨' : '🔴';

        let message = `${urgencyIcon} <b>SAÍDA - ${safeSymbol}</b>\n`;
        message += `<i>${safeName}</i>\n\n`;

        // CA e link
        message += `📍 CA: <code>${pool.tokenAddress}</code>\n`;
        if (pool.pairUrl) {
            message += `🔗 <a href="${pool.pairUrl}">Ver no DexScreener</a>\n\n`;
        }

        // Motivo da saída (seção principal)
        message += `━━━━━━━━━━━━━━━━━━━━\n`;
        message += `${typeEmoji} <b>${this.getExitTypeName(exitData.exitType)}</b>\n`;
        message += `${this.escapeHtml(exitData.reason)}\n`;
        message += `━━━━━━━━━━━━━━━━━━━━\n\n`;

        // P/L se disponível
        if (exitData.details.entryPrice && exitData.details.pnlPercent !== undefined) {
            const pnlEmoji = exitData.details.pnlPercent >= 0 ? '✅' : '❌';
            const pnlSign = exitData.details.pnlPercent >= 0 ? '+' : '';
            message += `<b>📊 Resultado:</b>\n`;
            message += `${pnlEmoji} P/L: <b>${pnlSign}${exitData.details.pnlPercent.toFixed(2)}%</b>\n`;
            message += `📈 Entry: $${exitData.details.entryPrice.toFixed(8)}\n`;
            message += `📉 Exit: $${exitData.details.priceAtExit.toFixed(8)}\n\n`;
        }

        // Dados do momento
        message += `<b>📈 Dados no Momento:</b>\n`;
        message += `💰 Preço: $${pool.price.toFixed(8)}\n`;
        message += `💧 TVL: $${this.formatNumber(pool.tvl)}\n`;
        message += `📊 Vol 5m: $${this.formatNumber(pool.volume5m)}\n`;
        message += `📦 Box Anterior: ${exitData.oldBox}\n\n`;

        // Informações adicionais
        if (exitData.details.supertrend) {
            message += `📈 Supertrend: ${exitData.details.supertrend.state}\n`;
        }

        if (exitData.details.rugData?.isRug) {
            message += `\n⚠️ <b>ALERTA RUG:</b>\n`;
            message += `📉 Queda Preço: ${(exitData.details.rugData.priceDropPercent * 100).toFixed(1)}%\n`;
            message += `📉 Queda TVL: ${(exitData.details.rugData.tvlDropPercent * 100).toFixed(1)}%\n`;
        }

        if (exitData.details.recoveryFibs) {
            const fibs = exitData.details.recoveryFibs;
            message += `\n📐 <b>Recovery Fibs:</b>\n`;
            message += `🔵 Teal: $${fibs.fibTeal.toFixed(8)}\n`;
            message += `🟡 Yellow: $${fibs.fibYellow.toFixed(8)}\n`;
        }

        // Vela verde
        if (exitData.waitedForGreenCandle) {
            message += `\n✅ <i>Saída executada em vela verde</i>\n`;
        }

        message += `\n⏰ ${new Date().toLocaleTimeString('pt-BR')}`;

        await this.sendMessage(message);
    }

    /**
     * Legacy method for backward compatibility
     */
    async sendExitSignalLegacy(pool: PoolData, reason: string, oldBox: string) {
        const message = `
🔴 *SAÍDA*
Token: ${pool.symbol || 'TOKEN'} (${pool.tokenAddress})
Motivo: ${reason}
Box Anterior: ${oldBox}
Preço: $${pool.price}
Hora: ${new Date().toISOString()}
        `;
        await this.sendMessage(message);
    }

    private getExitTypeEmoji(type: ExitType): string {
        const emojis: Record<ExitType, string> = {
            'TAKE_PROFIT': '💰',
            'STOP_LOSS': '🛑',
            'RECOVERY_FIB_TEAL': '🔵',
            'RECOVERY_FIB_YELLOW': '🟡',
            'TIRED_COIN': '😴',
            'RUG_EMERGENCY': '🚨',
            'SUPERTREND_BREAK': '📉',
            'TREND_BREAKDOWN': '💥',
            'BOX_TRANSITION': '📦',
        };
        return emojis[type] || '📤';
    }

    private getExitTypeName(type: ExitType): string {
        const names: Record<ExitType, string> = {
            'TAKE_PROFIT': 'TAKE PROFIT',
            'STOP_LOSS': 'STOP LOSS',
            'RECOVERY_FIB_TEAL': 'RECOVERY - Fib Teal (0.51)',
            'RECOVERY_FIB_YELLOW': 'RECOVERY - Fib Yellow (0.49)',
            'TIRED_COIN': 'TOKEN EXAUSTO',
            'RUG_EMERGENCY': 'RUG DETECTADO - EMERGÊNCIA',
            'SUPERTREND_BREAK': 'Quebra de Supertrend',
            'TREND_BREAKDOWN': 'TREND BREAKDOWN',
            'BOX_TRANSITION': 'Transição de Box',
        };
        return names[type] || type;
    }

    async sendStartupMessage() {
        const message = `
🚀 <b>BOT INICIADO v3.1</b>
<i>Ciclos Diferenciados + Notificações Seletivas</i>

<b>⏰ Ciclos de Monitoramento:</b>
• 📊 Análise Completa: a cada 5 min
• 👀 Posições Ativas: a cada 2 min

<b>📱 Notificações (apenas eventos importantes):</b>
• 🟢 Entrada em Box 1-6
• 🔄 Transição entre Boxes
• 🔴 Sinais de Saída

<b>📦 Boxes:</b>
• BOX_1 = 🔥 Mania (NÃO entrar)
• BOX_2 = ✅ Zona 0.618 (Entrada agressiva)
• BOX_3 = ✅ Zona 0.786 (Entrada defensiva)
• BOX_4 = 📈 Reaceleração
• BOX_5 = ⚠️ Distribuição
• BOX_6 = 💀 Último suspiro

<i>Sem spam de tokens rejeitados! ✨</i>
        `;
        await this.sendMessage(message);
    }

    async sendSummaryReport(tokens: MonitoredToken[]) {
        if (tokens.length === 0) {
            return;
        }

        // Categorize tokens
        const approved = tokens.filter(t => t.score?.isApproved);
        const alertBox56 = tokens.filter(t =>
            !t.score?.isApproved &&
            (t.possibleBox === 'BOX_5' || t.possibleBox === 'BOX_6')
        );
        const rejected = tokens.filter(t =>
            !t.score?.isApproved &&
            t.possibleBox !== 'BOX_5' &&
            t.possibleBox !== 'BOX_6'
        );

        // Header
        let message = `📊 <b>RESUMO - ${tokens.length} TOKENS MONITORADOS</b>\n`;
        message += `✅ Aprovados: ${approved.length} | ⚠️ Alertas: ${alertBox56.length} | ❌ Rejeitados: ${rejected.length}\n\n`;

        // Legend
        message += `📖 <b>Legenda:</b>\n`;
        message += `• BOX_1 = 🔥 Mania (NÃO entrar)\n`;
        message += `• BOX_2 = ✅ Zona 0.618 (Entrada agressiva)\n`;
        message += `• BOX_3 = ✅ Zona 0.786 (Entrada defensiva)\n`;
        message += `• BOX_4 = 📈 Reaceleração\n`;
        message += `• BOX_5 = ⚠️ Distribuição (Preparar saída)\n`;
        message += `• BOX_6 = 💀 Último suspiro (Alto risco)\n`;
        message += `• OUTSIDE = ⏳ Aguardando zona\n\n`;

        // ============================================
        // SECTION 1: APPROVED - Full details
        // ============================================
        if (approved.length > 0) {
            message += `<b>✅ APROVADOS (Score ≥ 7)</b>\n`;
            message += `━━━━━━━━━━━━━━━━━━━━\n`;

            for (const token of approved.slice(0, 8)) {
                message += this.formatTokenFull(token);
            }

            if (approved.length > 8) {
                message += `<i>...e mais ${approved.length - 8} aprovados</i>\n`;
            }
        }

        await this.sendMessage(message);

        // ============================================
        // SECTION 2: ALERTS Box 5/6 - Full details (separate message)
        // ============================================
        if (alertBox56.length > 0) {
            let alertMsg = `⚠️ <b>ALERTAS BOX 5/6 (Alto Risco)</b>\n`;
            alertMsg += `<i>Score baixo, mas oportunidade detectada:</i>\n`;
            alertMsg += `━━━━━━━━━━━━━━━━━━━━\n`;

            for (const token of alertBox56.slice(0, 6)) {
                alertMsg += this.formatTokenFull(token, true);
            }

            if (alertBox56.length > 6) {
                alertMsg += `<i>...e mais ${alertBox56.length - 6} alertas</i>\n`;
            }

            await this.sendMessage(alertMsg);
        }

        // ============================================
        // SECTION 3: REJECTED - Full details (separate message)
        // ============================================
        if (rejected.length > 0) {
            let rejectedMsg = `❌ <b>REJEITADOS (${rejected.length} tokens)</b>\n`;
            rejectedMsg += `━━━━━━━━━━━━━━━━━━━━\n`;

            for (const token of rejected.slice(0, 8)) {
                rejectedMsg += this.formatTokenFull(token);
            }

            if (rejected.length > 8) {
                rejectedMsg += `<i>...e mais ${rejected.length - 8} rejeitados</i>\n`;
            }

            await this.sendMessage(rejectedMsg);
        }
    }

    /**
     * Format a single token with FULL details (CA, name, price, TVL, vol, box, reason)
     */
    private formatTokenFull(token: MonitoredToken, isAlert: boolean = false): string {
        const safeSymbol = this.escapeHtml(token.symbol);
        const score = token.score;

        // Score breakdown
        const scoreStr = score
            ? `[${score.pillars.total}/11 | T${score.pillars.trend} V${score.pillars.volume} P${score.pillars.poolHealth} R${score.pillars.risk}]`
            : '';

        // Trend icon
        const trendIcon = score?.trend.isUp ? '📈' : score?.trend.isDown ? '📉' : '➡️';
        const tiredIcon = score?.tired.isTired ? ' 😴' : '';

        // Box to show (for alerts, show possibleBox)
        const displayBox = isAlert && token.possibleBox ? token.possibleBox : token.box;
        const displayReason = isAlert && token.possibleBoxReason
            ? token.possibleBoxReason
            : token.reason;

        let msg = `<b>${safeSymbol}</b> ${trendIcon}${tiredIcon}\n`;
        msg += `📍 CA: <code>${token.address}</code>\n`;

        // Add pool link if available
        if (token.pairUrl) {
            msg += `🔗 <a href="${token.pairUrl}">Ver no DexScreener</a>\n`;
        }

        msg += `💰 Preço: $${token.price.toFixed(8)}\n`;
        msg += `💧 TVL: $${this.formatNumber(token.tvl)} | Vol 5m: $${this.formatNumber(token.volume5m)}\n`;
        msg += `📦 ${displayBox} ${scoreStr}\n`;
        msg += `${this.escapeHtml(displayReason)}\n`;
        msg += `---\n`;

        return msg;
    }

    /**
     * Send alert for trend breakdown (nuclear option)
     */
    async sendTrendBreakdownAlert(pool: PoolData, score: TokenScore) {
        const message = `
🚨 <b>TREND BREAKDOWN!</b>

<b>${this.escapeHtml(pool.symbol || 'TOKEN')}</b>
📍 CA: <code>${pool.tokenAddress}</code>
💰 Preço: $${pool.price}
💧 TVL: $${this.formatNumber(pool.tvl)}

⚠️ <b>Queda de ${(score.trend.priceVsAvg * -100).toFixed(1)}% vs média</b>

<b>Score:</b> ${score.pillars.total}/11
• Tendência: ${score.pillars.trend}/3
• Volume: ${score.pillars.volume}/3
• Pool: ${score.pillars.poolHealth}/3
• Risco: ${score.pillars.risk}/2

<b>AÇÃO:</b> Forçar saída imediata.
        `;
        await this.sendMessage(message);
    }

    private async sendMessage(msg: string) {
        try {
            await this.bot.telegram.sendMessage(this.chatId, msg, { parse_mode: 'HTML' });
        } catch (error) {
            console.error('Failed to send Telegram message:', error);
        }
    }

    private formatNumber(num: number): string {
        return new Intl.NumberFormat('en-US', { notation: "compact", maximumFractionDigits: 1 }).format(num);
    }

    private escapeHtml(text: string): string {
        return text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }
}
