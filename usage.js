const usagePanel = document.getElementById('usage-status');
const usageCount = document.getElementById('usage-count');
const usageBar = document.getElementById('usage-bar');
const refillLabel = document.getElementById('usage-refill');
const cooldownLabel = document.getElementById('usage-cooldown');

let usageRequest = 0;
let usageTimer;
let remainingAttempts = null;
let refillAt = 0;
let cooldownUntil = 0;

function usageBlocked() {
    return Date.now() < cooldownUntil || remainingAttempts === 0;
}

function resetUsage(session) {
    usageRequest++;
    clearTimeout(usageTimer);
    remainingAttempts = null;
    refillAt = cooldownUntil = 0;
    usagePanel.hidden = !session;
    usageBar.hidden = true;
    usageCount.textContent = session ? 'Checking remaining attempts…' : '';
    refillLabel.textContent = cooldownLabel.textContent = '';
    if (session) refreshUsage(session);
}

function formatWait(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    return [hours, minutes, seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function tickUsage() {
    const now = Date.now();
    const refill = Math.ceil((refillAt - now) / 1000);
    const cooldown = Math.ceil((cooldownUntil - now) / 1000);
    if (refillAt && refill <= 0) {
        refillLabel.textContent = 'Checking for your next attempt…';
        refreshUsage();
        return;
    }

    refillLabel.textContent = refill > 0 ? `Next refill in ${formatWait(refill)}` : '';
    cooldownLabel.textContent = cooldown > 0 && remainingAttempts > 0 ? `Generate again in ${cooldown}s` : '';
    updateGenerateButton();
    if (refill > 0 || cooldown > 0) usageTimer = setTimeout(tickUsage, 1000);
}

// The server calculates both waits. Only the displayed countdown runs locally.
async function refreshUsage(session) {
    if (!currentUserId) return;
    const request = ++usageRequest;
    try {
        session ??= (await supabaseClient.auth.getSession()).data.session;
        if (request !== usageRequest || session?.user.id !== currentUserId) return;
        const response = await fetch('/api/usage', {
            headers: { Authorization: 'Bearer ' + session.access_token },
            signal: AbortSignal.timeout(15000)
        });
        if (!response.ok) throw new Error('Usage unavailable');
        const usage = await response.json();
        if (request !== usageRequest) return;

        clearTimeout(usageTimer);
        remainingAttempts = usage.remaining;
        usageBar.max = usage.daily_limit;
        usageBar.value = usage.remaining;
        usageBar.hidden = false;
        usageCount.textContent = `${usage.remaining} of ${usage.daily_limit} attempts remaining`;
        const now = Date.now();
        refillAt = usage.refill_seconds ? now + usage.refill_seconds * 1000 : 0;
        cooldownUntil = now + usage.cooldown_seconds * 1000;
        tickUsage();
    } catch {
        if (request !== usageRequest) return;
        clearTimeout(usageTimer);
        usageCount.textContent = 'Usage unavailable. Retrying shortly.';
        usageBar.hidden = true;
        refillLabel.textContent = cooldownLabel.textContent = '';
        updateGenerateButton();
        usageTimer = setTimeout(refreshUsage, 30000);
    }
}

document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshUsage();
});
