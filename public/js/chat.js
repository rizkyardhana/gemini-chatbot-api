// Gemini AI Chatbot - JavaScript

const chatMessages = document.getElementById('chatMessages');
const chatInput = document.getElementById('chatInput');
const sendButton = document.getElementById('sendButton');
const clearButton = document.getElementById('clearButton');
const modelSelect = document.getElementById('modelSelect');

let sessionId = 'session-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);

// Add message to chat
function addMessage(content, isUser) {
  const messageDiv = document.createElement('div');
  messageDiv.className = `message ${isUser ? 'user' : 'bot'}`;
  
  const avatarIcon = isUser ? 'fa-user' : 'fa-robot';
  
  messageDiv.innerHTML = `
    <div class="message-avatar">
      <i class="fas ${avatarIcon}"></i>
    </div>
    <div class="message-content">${escapeHtml(content)}</div>
  `;
  
  chatMessages.appendChild(messageDiv);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// Add loading message
function addLoadingMessage() {
  const messageDiv = document.createElement('div');
  messageDiv.className = 'message bot loading';
  messageDiv.id = 'loadingMessage';
  messageDiv.innerHTML = `
    <div class="message-avatar">
      <i class="fas fa-robot"></i>
    </div>
    <div class="message-content">
      <div class="typing-container">
        <span></span>
        <span></span>
        <span></span>
      </div>
    </div>
  `;
  chatMessages.appendChild(messageDiv);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// Remove loading message
function removeLoadingMessage() {
  const loadingMessage = document.getElementById('loadingMessage');
  if (loadingMessage) loadingMessage.remove();
}

// Escape HTML
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML.replace(/\n/g, '<br>');
}

// Send message
async function sendMessage() {
  const message = chatInput.value.trim();
  if (!message) return;
  
  chatInput.disabled = true;
  sendButton.disabled = true;
  
  addMessage(message, true);
  chatInput.value = '';
  
  addLoadingMessage();
  
  try {
    const response = await fetch('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: message,
        sessionId: sessionId,
        clearHistory: false
      })
    });
    
    const data = await response.json();
    removeLoadingMessage();
    
    if (data.success) {
      addMessage(data.data.response, false);
    } else {
      addMessage('❌ Error: ' + data.error, false);
    }
  } catch (error) {
    removeLoadingMessage();
    addMessage('❌ Connection Error: ' + error.message, false);
  }
  
  chatInput.disabled = false;
  sendButton.disabled = false;
  chatInput.focus();
}

// Clear chat
async function clearChat() {
  try {
    await fetch(`/history/${sessionId}`, { method: 'DELETE' });
    
    chatMessages.innerHTML = `
      <div class="message bot">
        <div class="message-avatar">
          <i class="fas fa-robot"></i>
        </div>
        <div class="message-content">
          <i class="fas fa-check-circle" style="color: #4ade80;"></i> Obrolan telah dihapus.<br>
          Ada yang bisa saya bantu lagi?
        </div>
      </div>
    `;
    
    sessionId = 'session-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
  } catch (error) {
    console.error('Error clearing chat:', error);
  }
}

// Event listeners
sendButton.addEventListener('click', sendMessage);

chatInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') sendMessage();
});

clearButton.addEventListener('click', clearChat);

// Model switch handler
modelSelect.addEventListener('change', async (e) => {
  const model = e.target.value;
  try {
    const response = await fetch('/switch-model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: model })
    });
    
    const data = await response.json();
    if (data.success) {
      addMessage(`✨ Model switched to <strong>${model}</strong>`, false);
    }
  } catch (error) {
    console.error('Error switching model:', error);
  }
});

