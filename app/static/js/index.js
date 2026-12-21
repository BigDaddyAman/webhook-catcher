        dayjs.extend(window.dayjs_plugin_relativeTime);

        document.addEventListener('DOMContentLoaded', function() {
            const webhookUrl = document.getElementById('webhook-url');
            const curlUrl = document.getElementById('curl-url');
            if (webhookUrl) webhookUrl.textContent = window.location.origin + '/webhook';
            if (curlUrl) curlUrl.textContent = window.location.origin;

            const baseUrl = window.location.origin;
            ['unix', 'windows', 'powershell'].forEach(type => {
                const el = document.getElementById(`curl-url-${type}`);
                if (el) el.textContent = baseUrl;
            });

            const webhookUrlDisplay = document.getElementById('webhook-url-display');
            if (webhookUrlDisplay) {
                webhookUrlDisplay.textContent = window.location.origin + '/webhook';
            }
            
            loadConfigStatus();
            
            setInterval(loadConfigStatus, 30000);
        });

        function copyWebhookUrl() {
            const url = window.location.origin + '/webhook';
            navigator.clipboard.writeText(url);
            const btn = event.target;
            btn.innerText = '✅ Copied!';
            setTimeout(() => btn.innerText = '📋 Copy', 2000);
        }

        function formatJSON(str) {
            try {
                return JSON.stringify(JSON.parse(str), null, 2);
            } catch {
                return str;
            }
        }

        async function executeAdminOperation(operation, operationName) {
            try {
                let result = await operation();
                return result;
            } catch (error) {
                console.log(`Operation ${operationName} failed:`, error);
                
                const is401 = error.status === 401 || 
                             (error.response && error.response.status === 401) ||
                             (error.message && error.message.includes('401')) ||
                             (error.message && error.message.includes('Admin token required'));
                
                if (is401) {
                    console.log('401 detected, showing admin modal');
                    return new Promise((resolve, reject) => {
                        const retry = async () => {
                            try {
                                console.log('Retrying operation with token:', currentAdminToken ? 'provided' : 'missing');
                                const result = await operation(currentAdminToken);
                                resolve(result);
                            } catch (retryError) {
                                console.log('Retry failed:', retryError);
                                const isRetry401 = retryError.status === 401 || 
                                                 (retryError.response && retryError.response.status === 401) ||
                                                 (retryError.message && retryError.message.includes('401')) ||
                                                 (retryError.message && retryError.message.includes('Admin token required'));
                                
                                if (isRetry401) {
                                    alert('❌ Invalid admin token. Please try again.');
                                    currentAdminToken = null;
                                    showAdminModal(retry);
                                } else {
                                    alert(`❌ ${operationName} failed: ${retryError.message}`);
                                    reject(retryError);
                                }
                            }
                        };
                        showAdminModal(retry);
                    });
                } else {
                    throw error;
                }
            }
        }

        async function replayWebhook(btn) {
            if (!btn) return;
            
            const targetUrl = btn.previousElementSibling?.value?.trim();
            const webhookId = btn.closest('.webhook-item')?.dataset?.id;
            
            if (!targetUrl) {
                alert('Please enter a target URL');
                return;
            }
            
            if (!webhookId) {
                console.error('No webhook ID found');
                return;
            }


            btn.innerHTML = '⏳ Sending...';
            btn.disabled = true;

            try {
                await executeAdminOperation(async (token) => {
                    console.log('Executing replay operation, token provided:', !!token);
                    
                    const headers = {
                        'Content-Type': 'application/json'
                    };
                    if (token) {
                        headers['X-Admin-Token'] = token;
                        console.log('Added admin token to headers');
                    }
                    
                    const response = await fetch(`/replay/${webhookId}`, {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({ target_url: targetUrl })
                    });
                    
                    console.log('Replay response status:', response.status);
                    
                    if (!response.ok) {
                        let errorMessage = `HTTP ${response.status}`;
                        try {
                            const errorData = await response.json();
                            errorMessage = errorData.detail || errorMessage;
                        } catch (e) {
                            errorMessage = response.statusText || errorMessage;
                        }
                        
                        const err = new Error(errorMessage);
                        err.status = response.status;
                        err.response = response;
                        
                        console.log('Throwing error with status:', err.status);
                        throw err;
                    }
                    
                    return await response.json();
                }, 'Replay webhook');
                
                console.log('Replay successful');
                btn.innerHTML = '✅ Sent!';
                btn.className = 'px-4 py-2 bg-green-500 text-white rounded';
                
            } catch (error) {
                console.error('Final replay error:', error);
                if (!error.status || error.status !== 401) {
                    btn.innerHTML = '❌ Failed!';
                    btn.className = 'px-4 py-2 bg-red-500 text-white rounded';
                    alert(`Replay failed: ${error.message}`);
                }
            }

            setTimeout(() => {
                btn.disabled = false;
                btn.innerHTML = '🔄 Replay';
                btn.className = 'px-4 py-2 bg-blue-500 text-white rounded hover:bg-blue-600 transition';
            }, 2000);
        }

        async function sendTestWebhook() {
            const textarea = document.getElementById('test-payload');
            let payload = textarea.value.trim();
            
            try {
                if (!payload) {
                    payload = '{}';
                }
                
                JSON.parse(payload);
                
                const response = await fetch('/test', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: payload
                });
                
                const result = await response.json();
                if (!response.ok) {
                    throw new Error(result.detail || 'Failed to send webhook');
                }
                
                alert(`✅ Test webhook sent!\nStatus: ${result.response_status}\nURL: ${result.url}`);
                
            } catch (error) {
                if (error instanceof SyntaxError) {
                    alert('❌ Invalid JSON format. Example: {"event": "test", "message": "Hello"}');
                } else {
                    alert(`❌ ${error.message || 'Failed to send test webhook'}`);
                }
                console.error(error);
            }
        }

        function highlightSearch(element, search) {
            const literal = search.replace(/[.*+?^$\u007b\u007d()|[\]\\]/g, '\\$&');
            const pattern = new RegExp('(' + literal + ')', 'gi');
            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
            const nodes = [];
            while (walker.nextNode()) nodes.push(walker.currentNode);
            for (const node of nodes) {
                const parts = node.data.split(pattern);
                if (parts.length === 1) continue;
                const fragment = document.createDocumentFragment();
                parts.forEach((text, index) => {
                    if (index % 2 === 0) {
                        fragment.append(text);
                    } else {
                        const mark = document.createElement('mark');
                        mark.textContent = text;
                        fragment.append(mark);
                    }
                });
                node.replaceWith(fragment);
            }
        }

        function formatRelativeTime(timestamp) {
            return dayjs(timestamp).fromNow();
        }

        function toggleDarkMode() {
            const html = document.documentElement;
            const isDark = html.classList.toggle('dark');
            localStorage.setItem('darkMode', isDark);
            
            const currentScroll = window.scrollY;
            requestAnimationFrame(() => window.scrollTo(0, currentScroll));
        }

        async function loadConfigStatus() {
            try {
                const response = await fetch('/config');
                const config = await response.json();
                
                document.getElementById('total-count').textContent = config.total_webhooks;
                
                const adminStatus = document.getElementById('admin-status');
                if (config.admin_protection_enabled) {
                    adminStatus.classList.remove('hidden');
                    adminStatus.classList.add('bg-yellow-100', 'text-yellow-800', 'dark:bg-yellow-900', 'dark:text-yellow-200');
                } else {
                    adminStatus.classList.add('hidden');
                }
                
            } catch (error) {
                console.error('Failed to load config:', error);
                document.getElementById('total-count').textContent = '0';
            }
        }

        if (localStorage.getItem('darkMode') === null) {
            if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
                document.documentElement.classList.add('dark');
                localStorage.setItem('darkMode', 'true');
            }
        } else if (localStorage.getItem('darkMode') === 'true') {
            document.documentElement.classList.add('dark');
        }

        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => {
            if (localStorage.getItem('darkMode') === null) {
                document.documentElement.classList.toggle('dark', e.matches);
            }
        });

        document.addEventListener('htmx:afterSwap', function(event) {
            const target = event.target;
            if (!target) return;

            const logCount = document.querySelector('.log-count');
            const webhookItems = document.querySelectorAll('#logs .webhook-item');
            if (logCount && webhookItems) {
                const total = webhookItems.length;
                logCount.textContent = `Showing ${total} log${total !== 1 ? 's' : ''}`;
            }

            const searchTerm = document.querySelector('input[name="search"]')?.value;
            target.querySelectorAll('pre code').forEach((el) => {
                let content = el.textContent;
                try {
                    content = JSON.stringify(JSON.parse(content), null, 2);
                } catch (e) {
                    
                }
                el.textContent = content;
                try {
                    Prism.highlightElement(el);
                    if (searchTerm) highlightSearch(el, searchTerm);
                } catch (e) {
                    console.error('Prism highlighting error:', e);
                }
            });
        });

        function copyCurlCommand(type) {
            const baseUrl = window.location.origin;
            const curlCmd = `curl -X POST ${baseUrl}/webhook -H "Content-Type: application/json" -d "{\\"event\\": \\"test\\", \\"message\\": \\"Hello World\\"}"`;
            
            navigator.clipboard.writeText(curlCmd);
            const btn = event.target;
            btn.innerText = '✅ Copied!';
            setTimeout(() => btn.innerText = '📋 Copy Command', 2000);
        }

        let currentAdminToken = null;
        let pendingAdminOperation = null;

        function showAdminModal(operation) {
            pendingAdminOperation = operation;
            document.getElementById('admin-modal').classList.remove('hidden');
            document.getElementById('admin-token-input').focus();
        }

        function cancelAdminModal() {
            document.getElementById('admin-modal').classList.add('hidden');
            document.getElementById('admin-token-input').value = '';
            pendingAdminOperation = null;
            currentAdminToken = null;
        }

        function submitAdminToken() {
            const token = document.getElementById('admin-token-input').value.trim();
            if (!token) {
                alert('Please enter a token');
                return;
            }
            
            currentAdminToken = token;
            document.getElementById('admin-modal').classList.add('hidden');
            document.getElementById('admin-token-input').value = '';
            
            if (pendingAdminOperation) {
                const operation = pendingAdminOperation;
                pendingAdminOperation = null;
                operation();
                currentAdminToken = null;
            }
        }

        async function clearLogsWithModal() {
            const confirmed = confirm('Are you sure you want to clear all webhook logs? This action cannot be undone.');
            if (!confirmed) return;
            
            try {
                console.log('Attempting to clear logs');
                
                const response = await fetch('/clear', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' }
                });
                
                console.log('Clear response status:', response.status);
                
                if (response.status === 401) {
                    console.log('Got 401, showing admin modal for clear');
                    showAdminModal(async () => {
                        console.log('Retrying clear with admin token');
                        try {
                            const retryResponse = await fetch('/clear', {
                                method: 'POST',
                                headers: { 
                                    'Content-Type': 'application/json',
                                    'X-Admin-Token': currentAdminToken 
                                }
                            });
                            
                            if (retryResponse.ok) {
                                alert('✅ Logs cleared successfully!');
                                document.getElementById('logs').innerHTML = `
                                    <div class="p-8 text-center text-gray-500 dark:text-gray-400">
                                        <div class="text-6xl mb-4">📭</div>
                                        <h3 class="text-xl font-bold mb-2">No webhooks yet</h3>
                                        <p>Send a test webhook to get started!</p>
                                    </div>
                                `;
                                loadConfigStatus();
                            } else {
                                alert('❌ Clear failed - invalid admin token');
                            }
                        } catch (retryError) {
                            alert('❌ Clear failed: ' + retryError.message);
                        }
                    });
                    return; 
                }
                
                if (response.ok) {
                    alert('✅ Logs cleared successfully!');
                    document.getElementById('logs').innerHTML = `
                        <div class="p-8 text-center text-gray-500 dark:text-gray-400">
                            <div class="text-6xl mb-4">📭</div>
                            <h3 class="text-xl font-bold mb-2">No webhooks yet</h3>
                            <p>Send a test webhook to get started!</p>
                        </div>
                    `;
                    loadConfigStatus();
                } else {
                    alert('❌ Clear failed: HTTP ' + response.status);
                }
                
            } catch (error) {
                console.error('Clear error:', error);
                alert('❌ Network error: ' + error.message);
            }
        }

        document.addEventListener('keydown', function(e) {
            if (e.key === 'Escape' && !document.getElementById('admin-modal').classList.contains('hidden')) {
                cancelAdminModal();
            }
            if (e.key === 'Enter' && !document.getElementById('admin-modal').classList.contains('hidden')) {
                submitAdminToken();
            }
        });

