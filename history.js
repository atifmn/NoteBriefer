const historyButton = document.getElementById('history-btn');
const historyDrawer = document.getElementById('history-drawer');
const historyList = document.getElementById('history-list');
const historyStatus = document.getElementById('history-status');
const moreHistory = document.getElementById('more-history');
const historyPage = document.getElementById('history-page');
const entry = document.getElementById('entry');
const entryName = document.getElementById('entry-name');
const entryNotes = document.getElementById('entry-notes');
const entrySummary = document.getElementById('entry-summary');
const entryStatus = document.getElementById('entry-status');
const deleteButton = document.getElementById('delete-summary');
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

// Ignore responses from a previous page or a previous signed-in account.
let listRequest = 0;
let pageRequest = 0;
let openId = null;

function resetHistory() {
    listRequest++;
    historyDrawer.close();
    historyButton.hidden = !currentUserId;
    historyList.replaceChildren();
    historyStatus.textContent = '';
    showHistoryPage();
}

historyButton.addEventListener('click', () => {
    historyDrawer.showModal();
    historyDrawer.scrollTop = 0;
    loadHistory();
});

// Clicking Home while already at #new doesn't fire a hashchange.
for (const link of document.querySelectorAll('a[href="#new"]')) {
    link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        historyDrawer.close();
        if (location.hash === '#new') returnHome();
    });
}

function returnHome() {
    // Navigation must never discard a live stream or the only copy of a result.
    if (!generation && !unsavedSummary) resetSummarizer();
    window.scrollTo(0, 0);
}

window.addEventListener('pageshow', event => {
    if (event.persisted && historyPage.hidden) returnHome();
});
moreHistory.addEventListener('click', () => loadHistory(historyList.childElementCount));

async function loadHistory(offset = 0) {
    const request = ++listRequest;
    const pageSize = 25;
    if (!offset) historyList.replaceChildren();
    moreHistory.hidden = true;
    historyStatus.textContent = 'Loading history…';

    // Fetch one extra row to see if another page exists. Leave the notes on the server.
    const { data, error } = await supabaseClient.from('summary_history')
        .select('id, file_name, created_at')
        .eq('user_id', currentUserId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + pageSize);
    if (request !== listRequest) return;
    if (error) {
        historyStatus.textContent = 'Could not load history. Close and reopen to try again.';
        return;
    }

    for (const row of data.slice(0, pageSize)) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = '#history/' + row.id;
        link.textContent = row.file_name;
        if (row.id === openId) link.setAttribute('aria-current', 'page');
        const date = document.createElement('time');
        date.dateTime = row.created_at;
        date.textContent = dateFormat.format(new Date(row.created_at));
        link.append(date);
        link.addEventListener('click', () => historyDrawer.close());
        item.append(link);
        historyList.append(item);
    }
    historyStatus.textContent = historyList.children.length ? '' : 'Your saved summaries will appear here.';
    moreHistory.hidden = data.length <= pageSize;
}

// A separate, bookmarkable view. Saved notes never enter the file input or Generate handler.
window.addEventListener('hashchange', showHistoryPage);
async function showHistoryPage() {
    const request = ++pageRequest;
    historyDrawer.close();
    openId = null;
    entry.hidden = true;
    deleteButton.hidden = true;
    document.getElementById('notes-preview').open = false;
    entryName.textContent = '';
    entryNotes.textContent = '';
    entrySummary.replaceChildren();
    const date = document.getElementById('entry-date');
    date.textContent = '';
    date.removeAttribute('datetime');
    entryStatus.textContent = '';

    const viewing = location.hash.startsWith('#history/');
    historyPage.hidden = !viewing;
    document.getElementById('gui-container').hidden = viewing;
    if (!viewing) {
        returnHome();
        return;
    }
    if (!currentUserId) {
        entryStatus.textContent = 'Sign in to view your saved summaries.';
        return;
    }

    entryStatus.textContent = 'Loading summary…';
    const id = location.hash.slice('#history/'.length);
    const { data, error } = await supabaseClient.from('summary_history')
        .select('id, file_name, created_at, notes, summary')
        .eq('user_id', currentUserId)
        .eq('id', id)
        .maybeSingle();
    if (request !== pageRequest) return;
    if (error || !data) {
        entryStatus.textContent = error ? 'Could not load this summary.' : 'This summary is unavailable.';
        return;
    }

    openId = data.id;
    entryName.textContent = data.file_name;
    date.dateTime = data.created_at;
    date.textContent = dateFormat.format(new Date(data.created_at));
    entryNotes.textContent = data.notes;
    renderSummary(entrySummary, data.summary);
    entryStatus.textContent = '';
    entry.hidden = false;
    deleteButton.disabled = false;
    deleteButton.hidden = false;
    entryName.focus();
}

deleteButton.addEventListener('click', async () => {
    if (!openId || !confirm('Permanently delete this summary and its extracted notes?')) return;
    const request = pageRequest;
    deleteButton.disabled = true;
    const { data, error } = await supabaseClient.from('summary_history')
        .delete()
        .eq('user_id', currentUserId)
        .eq('id', openId)
        .select('id');
    if (request !== pageRequest) return;
    if (error || !data.length) {
        entryStatus.textContent = 'Could not confirm deletion. Refresh to check your history.';
        deleteButton.disabled = false;
        return;
    }

    history.replaceState(null, '', '#new');
    showHistoryPage();
    historyButton.click();
});
