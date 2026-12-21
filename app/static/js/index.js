        dayjs.extend(window.dayjs_plugin_relativeTime);

        document.addEventListener('DOMContentLoaded', function() {
            const url = `${window.location.origin}/webhook`;
            document.getElementById('webhook-url').textContent = url;
            document.getElementById('curl-command').textContent =
                `curl -X POST "${url}" -H "Content-Type: application/json" -d "{\\"event\\": \\"test\\"}"`;
            loadConfigStatus();
        });

        async function copyText(button, text) {
            const label = button.textContent;
            const status = document.getElementById('copy-status');
            try {
                await navigator.clipboard.writeText(text);
                status.textContent = button.textContent = 'Copied';
            } catch {
                status.textContent = button.textContent = 'Copy failed';
            }
            button.disabled = true;
            setTimeout(() => {
                button.disabled = false;
                button.textContent = label;
            }, 2000);
        }

        function copyWebhookUrl(button) {
            return copyText(button, document.getElementById('webhook-url').textContent);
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
                        const cancel = () => reject(new DOMException('Replay cancelled', 'AbortError'));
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
                                    alert('Invalid admin token. Try again.');
                                    currentAdminToken = null;
                                    showAdminModal(retry, cancel);
                                } else {
                                    reject(retryError);
                                }
                            }
                        };
                        showAdminModal(retry, cancel);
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


            btn.textContent = 'Sending…';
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
                btn.textContent = 'Sent';
                btn.dataset.state = 'success';
                
            } catch (error) {
                console.error('Final replay error:', error);
                if (error.name !== 'AbortError') {
                    btn.textContent = 'Failed';
                    btn.dataset.state = 'error';
                    alert(`Replay failed: ${error.message}`);
                }
            }

            setTimeout(() => {
                btn.disabled = false;
                btn.textContent = 'Replay';
                delete btn.dataset.state;
            }, 2000);
        }

        async function sendTestWebhook(button) {
            const textarea = document.getElementById('test-payload');
            const status = document.getElementById('test-status');
            const payload = textarea.value.trim() || '{}';
            button.disabled = true;
            status.textContent = 'Sending test webhook…';
            delete status.dataset.error;
            
            try {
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
                
                status.textContent = `Test webhook received (HTTP ${result.response_status}).`;
                
            } catch (error) {
                if (error instanceof SyntaxError) {
                    status.textContent = 'Enter valid JSON or leave the payload blank.';
                } else {
                    status.textContent = error.message || 'Failed to send test webhook.';
                }
                status.dataset.error = 'true';
            } finally {
                button.disabled = false;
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
                if (!response.ok) throw new Error('Configuration unavailable');
                const config = await response.json();
                
                document.getElementById('total-count').textContent = config.total_webhooks;
                document.getElementById('forwarding-status').textContent =
                    config.forwarding_enabled ? 'Forwarding enabled' : 'Forwarding disabled';
                
                const adminStatus = document.getElementById('admin-status');
                if (config.admin_protection_enabled) {
                    adminStatus.classList.remove('hidden');
                } else {
                    adminStatus.classList.add('hidden');
                }
                
            } catch (error) {
                console.error('Failed to load config:', error);
                document.getElementById('forwarding-status').textContent = 'Forwarding status unavailable';
            }
        }

        if (localStorage.getItem('darkMode') === null) {
            if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
                document.documentElement.classList.add('dark');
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

        function copyCurlCommand(button) {
            return copyText(button, document.getElementById('curl-command').textContent);
        }

        let currentAdminToken = null;
        let pendingAdminOperation = null;
        let pendingAdminCancel = null;
        const adminDialog = document.getElementById('admin-modal');

        function showAdminModal(operation, onCancel) {
            pendingAdminOperation = operation;
            pendingAdminCancel = onCancel;
            adminDialog.showModal();
        }

        function cancelAdminModal() {
            adminDialog.close();
            document.getElementById('admin-token-input').value = '';
            pendingAdminCancel?.();
            pendingAdminCancel = null;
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
            adminDialog.close();
            document.getElementById('admin-token-input').value = '';
            pendingAdminCancel = null;
            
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
                                alert('Logs cleared.');
                                htmx.trigger('#logs', 'refreshLogs');
                                loadConfigStatus();
                            } else {
                                alert('Could not clear the logs. Check your admin token.');
                            }
                        } catch (retryError) {
                            alert('Could not clear the logs. ' + retryError.message);
                        }
                    });
                    return; 
                }
                
                if (response.ok) {
                    alert('Logs cleared.');
                    htmx.trigger('#logs', 'refreshLogs');
                    loadConfigStatus();
                } else {
                    alert('Could not clear the logs. HTTP ' + response.status);
                }
                
            } catch (error) {
                console.error('Clear error:', error);
                alert('Could not reach the server. ' + error.message);
            }
        }

        adminDialog.addEventListener('cancel', event => {
            event.preventDefault();
            cancelAdminModal();
        });

