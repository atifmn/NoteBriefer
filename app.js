// Locate elements in the DOM (Document Object Model)
const actionButton = document.getElementById('action-btn');
const saveStatus = document.getElementById('save-status');
const usageStatus = document.getElementById('usage-status');
const fileInput = document.getElementById('file-input');
const fileStatus = document.getElementById('file-status');
const resultText = document.getElementById('result-text');
const signInPrompt = document.getElementById('sign-in-prompt');
const loginButton = document.getElementById('login-btn');
const logoutButton = document.getElementById('logout-btn');
const userStatus = document.getElementById('user-status');

const SUPABASE_URL = 'https://owaivsmckmdbqktrjisl.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_-PpuNLLEnz_BQXxMWL9p7g_1h7ALI2E';

const supabaseClient = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
);

// Change this if your backend uses a different route.
const API_URL = '/api/summarize';
const signInMessage = 'Sign in or create an account with Google to use the summarizer. (It\'s Free!)';

let preparedNotes = null;
let currentUserId;
let generation = null;
let retryAt = 0;
let retryTimer;
let unsavedSummary = false;

window.addEventListener('beforeunload', event => {
    if (generation || unsavedSummary) {
        event.preventDefault();
        event.returnValue = true;
    }
});

function renderSummary(element, markdown) {
    element.innerHTML = DOMPurify.sanitize(marked.parse(markdown), {
        ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'del', 'ul', 'ol', 'li', 'pre', 'code',
            'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
        ALLOWED_ATTR: []
    });
}

function resetSummarizer() {
    unsavedSummary = false;
    generation?.abort();
    generation = null;
    preparedNotes = null;
    fileInput.value = '';
    fileStatus.textContent = 'No file selected.';
    delete fileStatus.dataset.state;
    resultText.textContent = 'Your summary will appear here.';
    saveStatus.textContent = '';
    signInPrompt.textContent = '';
    updateGenerateButton();
}

function updateGenerateButton() {
    actionButton.disabled = !preparedNotes || Boolean(generation) || Date.now() < retryAt;
    fileInput.disabled = Boolean(generation);
}

function showUsage(response) {
    const remaining = response.headers.get('X-Summary-Remaining');
    if (remaining === null) return;
    usageStatus.textContent = `${remaining} ${remaining === '1' ? 'attempt' : 'attempts'} left in your rolling 24-hour window.`;
    const seconds = Number(response.headers.get('Retry-After'));
    if (!seconds) return;

    retryAt = Date.now() + seconds * 1000;
    const time = new Date(retryAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
    usageStatus.textContent += ` Try again at ${time}.`;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
        retryAt = 0;
        usageStatus.textContent = 'You can try again now.';
        updateGenerateButton();
    }, seconds * 1000);
}

// Determines which buttons to show based on if the user is logged in or not
function updateAuthDisplay(session) {
    const user = session?.user;
    const userId = user?.id ?? null;
    if (currentUserId !== userId) {
        clearTimeout(retryTimer);
        retryAt = 0;
        usageStatus.hidden = !userId;
        usageStatus.textContent = userId ? '5 attempts per 24 hours, at least 30 seconds apart.' : '';
        if (currentUserId) {
            resetSummarizer();
            history.replaceState(null, '', location.pathname);
        }
        currentUserId = userId;
        resetHistory();
    }
    updateGenerateButton();

    if (user) {
        signInPrompt.textContent = '';
        userStatus.textContent = `Signed in as ${user.email}`;
        loginButton.hidden = true;
        logoutButton.hidden = false;
    } else {
        userStatus.textContent = 'Not signed in';
        loginButton.hidden = false;
        logoutButton.hidden = true;
    }
}

loginButton.addEventListener('click', async function () {
    const {error} = await supabaseClient.auth.signInWithOAuth({
        provider: 'google',
        options: {
            redirectTo: window.location.origin
        }
    });

    if (error){
        userStatus.textContent = "Login Failed: " + error.message;
    }
    
});

logoutButton.addEventListener('click', async function () {
    const {error} = await supabaseClient.auth.signOut();

    if (error){
        userStatus.textContent = "Logout Failed: " + error.message;
    }
    
});

async function readPdf(file) {
    const pdfJsUrl = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438';
    const pdfjs = await import(`${pdfJsUrl}/legacy/build/pdf.min.mjs`);
    pdfjs.GlobalWorkerOptions.workerSrc = `${pdfJsUrl}/legacy/build/pdf.worker.min.mjs`;

    const task = pdfjs.getDocument({
        data: new Uint8Array(await file.arrayBuffer()),
        cMapUrl: `${pdfJsUrl}/cmaps/`,
        standardFontDataUrl: `${pdfJsUrl}/standard_fonts/`,
        wasmUrl: `${pdfJsUrl}/wasm/`
    });

    try {
        const pdf = await task.promise;
        const pages = [];
        for (let number = 1; number <= pdf.numPages; number++) {
            const page = await pdf.getPage(number);
            const { items } = await page.getTextContent();
            pages.push(items.map(item => item.str + (item.hasEOL ? '\n' : '')).join(''));
        }
        return pages.join('\n\n');
    } finally {
        await task.destroy();
    }
}

// Extract text in the browser so all file types use the same summary endpoint.
async function prepareFile(file) {
    const extension = file.name.split('.').pop().toLowerCase();
    let content;

    switch (extension) {
        case 'txt':
        case 'md':
            content = await file.text();
            break;
        case 'pdf':
            content = await readPdf(file);
            break;
        case 'docx':
            if (!window.mammoth) throw new Error('The Word reader could not load. Refresh and try again.');
            content = (await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
            break;
        default:
            throw new Error('Choose a .txt, .md, .pdf, or .docx file.');
    }

    content = content.trim();

    if (!content) {
        if (extension === 'pdf') {
            throw new Error('This PDF has no selectable text. Try a text-based PDF or paste the notes into a .txt file.');
        }
        throw new Error('The selected file has no readable text.');
    }

    return {
        fileName: file.name,
        content: content
    };
}

fileInput.addEventListener('change', async function () {
    const selectedFile = fileInput.files[0];
    if (selectedFile && !unsavedSummary) {
        resultText.textContent = 'Your summary will appear here.';
        saveStatus.textContent = '';
    }
    preparedNotes = null;
    updateGenerateButton();
    signInPrompt.textContent = '';

    if (!selectedFile) {
        delete fileStatus.dataset.state;
        fileStatus.textContent = 'No file selected.';
        return;
    }

    fileStatus.dataset.state = 'reading';
    fileStatus.textContent = `Reading: ${selectedFile.name}...`;
    try {
        const notes = await prepareFile(selectedFile);
        if (fileInput.files[0] !== selectedFile) return;
        preparedNotes = notes;
        fileStatus.dataset.state = 'ready';
        fileStatus.textContent = `Ready: ${selectedFile.name}`;
        updateGenerateButton();
    } catch (error) {
        if (fileInput.files[0] !== selectedFile) return;
        fileStatus.dataset.state = 'error';
        fileStatus.textContent = error.name === 'PasswordException'
            ? 'This PDF is password protected. Choose an unlocked copy.'
            : error.message;
    }
});

actionButton.addEventListener('click', async function () {
    if (actionButton.disabled) return;
    if (!currentUserId) {
        signInPrompt.textContent = signInMessage;
        return;
    }
    if (unsavedSummary && !confirm('This summary was not saved. Replace it with a new one?')) return;

    const notes = preparedNotes;
    const controller = new AbortController();
    generation = controller;
    unsavedSummary = false;
    updateGenerateButton();
    saveStatus.textContent = '';
    resultText.textContent = 'Generating summary...';
    let timeoutId;
    let summary = '';

    try {
        // Get the current access token, including any refreshed session.
        const { data: sessionData, error: sessionError } = await supabaseClient.auth.getSession();
        if (sessionError) throw sessionError;

        if (controller !== generation) return;
        if (!sessionData.session?.access_token || sessionData.session.user.id !== currentUserId) {
            throw new Error(signInMessage);
        }

        // Allow a little extra time to receive the server's two-minute timeout error.
        timeoutId = setTimeout(() => controller.abort(), 140_000);
        const response = await fetch(API_URL, {
            signal: controller.signal,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${sessionData.session.access_token}`
            },
            body: JSON.stringify(notes)
        });

        if (controller !== generation) return;
        showUsage(response);
        if (!response.ok) {
            if (response.status === 413) {
                throw new Error('These notes contain too much text. Try a shorter file.');
            }
            const data = await response.json().catch(error => {
                if (controller.signal.aborted) throw error;
                return {};
            });
            const message = data.error || 'The backend could not generate a summary.';
            if (response.status === 429) throw new Error(message);
            throw new Error(`Error ${data.status || response.status}: ${message}`);
        }

        // Each line is one message. A network chunk can split a line anywhere.
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let pending = '';
        while (true) {
            const { value, done } = await reader.read();
            if (controller !== generation) return;
            if (done) break;
            const lines = (pending + value).split('\n');
            pending = lines.pop();
            for (const line of lines) {
                const message = JSON.parse(line);
                if (message.done) {
                    unsavedSummary = !message.id;
                    if (message.id) {
                        preparedNotes = null;
                        fileInput.value = '';
                        fileStatus.textContent = `Summarized: ${notes.fileName}`;
                        const link = document.createElement('a');
                        link.href = '#history/' + message.id;
                        link.textContent = 'View saved summary';
                        saveStatus.replaceChildren('Saved to history. ', link);
                        if (historyDrawer.open) loadHistory();
                    } else {
                        saveStatus.textContent = 'Could not confirm the save. Copy this summary before leaving.';
                    }
                    return;
                }
                summary += message.text;
                renderSummary(resultText, summary);
            }
        }
        throw new Error('The summary stream ended early.');
    } catch (error) {
        if (controller !== generation) return;
        resultText.textContent = controller.signal.aborted
            ? 'The summary request timed out. Please try again later.'
            : summary ? 'The summary was interrupted. Please try again later.' : error.message;
    } finally {
        clearTimeout(timeoutId);
        controller.abort();
        if (generation === controller) {
            generation = null;
            updateGenerateButton();
        }
    }
});

// Includes the initial session as well as later sign-ins and sign-outs.
supabaseClient.auth.onAuthStateChange(function (_event, session) {
    updateAuthDisplay(session);
});
