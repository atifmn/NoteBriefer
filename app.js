// Locate elements in the DOM (Document Object Model)
const actionButton = document.getElementById('action-btn');
const resultBox = document.getElementById('result-box');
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
let isSignedIn = false;
let isGenerating = false;

function updateGenerateButton() {
    actionButton.disabled = !preparedNotes || isGenerating;
}

// Determines which buttons to show based on if the user is logged in or not
function updateAuthDisplay(session) {
    const user = session?.user;
    isSignedIn = Boolean(user);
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
    if (!preparedNotes || isGenerating) return;
    if (!isSignedIn) {
        signInPrompt.textContent = signInMessage;
        return;
    }

    const notes = preparedNotes;
    isGenerating = true;
    updateGenerateButton();
    resultText.textContent = 'Generating summary...';
    const controller = new AbortController();
    let timeoutId;
    let summary = '';

    try {
        // Get the current access token, including any refreshed session.
        const { data: sessionData, error: sessionError } = await supabaseClient.auth.getSession();
        if (sessionError) throw sessionError;

        updateAuthDisplay(sessionData.session);
        if (!sessionData.session?.access_token) {
            throw new Error(signInMessage);
        }

        // Allow a little extra time to receive the server's two-minute timeout error.
        timeoutId = setTimeout(() => controller.abort(), 130_000);
        const response = await fetch(API_URL, {
            signal: controller.signal,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${sessionData.session.access_token}`
            },
            body: JSON.stringify({ content: notes.content })
        });

        if (!response.ok) {
            if (response.status === 413) {
                throw new Error('These notes contain too much text. Try a shorter file.');
            }
            const data = await response.json().catch(error => {
                if (controller.signal.aborted) throw error;
                return {};
            });
            const message = data.error || 'The backend could not generate a summary.';
            throw new Error(`Error ${data.status || response.status}: ${message}`);
        }

        // Read text as it arrives and update the formatted summary.
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            summary += value;
            resultText.innerHTML = DOMPurify.sanitize(marked.parse(summary));
        }
        if (!summary.trim()) throw new Error('The AI returned no summary. Please try again later.');
    } catch (error) {
        resultText.textContent = controller.signal.aborted
            ? 'The summary request timed out. Please try again later.'
            : summary ? 'The summary was interrupted. Please try again later.' : error.message;
    } finally {
        clearTimeout(timeoutId);
        controller.abort();
        isGenerating = false;
        updateGenerateButton();
    }
});

async function initializeAuth() {
    const { data, error } = await supabaseClient.auth.getSession();

    if (error) {
        userStatus.textContent = `Authentication error: ${error.message}`;
        return;
    }

    updateAuthDisplay(data.session);
}

supabaseClient.auth.onAuthStateChange(function (_event, session) {
    updateAuthDisplay(session);
});

initializeAuth();
