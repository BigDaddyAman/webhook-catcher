        document.addEventListener('DOMContentLoaded', function() {
            dayjs.extend(window.dayjs_plugin_relativeTime);
        });

        function toggleDarkMode() {
            const html = document.documentElement;
            html.classList.toggle('dark');
            localStorage.setItem('darkMode', html.classList.contains('dark'));
        }

        const preferredTheme = matchMedia('(prefers-color-scheme: dark)');
        const savedTheme = localStorage.getItem('darkMode');
        document.documentElement.classList.toggle('dark', savedTheme === null ? preferredTheme.matches : savedTheme === 'true');
        preferredTheme.addEventListener('change', event => {
            if (localStorage.getItem('darkMode') === null) {
                document.documentElement.classList.toggle('dark', event.matches);
            }
        });
        document.addEventListener('htmx:afterSwap', function(evt) {
            if (!evt.target) return;
            
            evt.target.querySelectorAll('[data-timestamp]').forEach(el => {
                el.textContent = dayjs(el.dataset.timestamp).fromNow();
            });

            evt.target.querySelectorAll('pre code').forEach(block => {
                Prism.highlightElement(block);
            });
        });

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

        window.replayWebhook = async function(btn) {
            try {
                const webhookItem = btn.closest('.webhook-item');
                if (!webhookItem) {
                    console.error('Could not find webhook item');
                    return;
                }
                
                const webhookId = webhookItem.dataset.id;
                const targetUrl = btn.previousElementSibling.value;
                
                if (!webhookId) {
                    console.error('No webhook ID found');
                    return;
                }

                if (!targetUrl) {
                    alert('Please enter a target URL');
                    return;
                }

                btn.textContent = 'Sending…';
                btn.disabled = true;
                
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
        };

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

        window.clearLogsWithModal = async function() {
            const confirmed = confirm('Are you sure you want to clear all webhook logs?\n\nThis action cannot be undone and will remove all stored webhooks.');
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
                                window.location.reload();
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
                    window.location.reload();
                } else {
                    alert('Could not clear the logs. HTTP ' + response.status);
                }
                
            } catch (error) {
                console.error('Clear error:', error);
                alert('Could not reach the server. ' + error.message);
            }
        };

        document.addEventListener('DOMContentLoaded', async function() {
            try {
                const response = await fetch('/config');
                const config = await response.json();
                
                const adminStatus = document.getElementById('admin-status');
                if (config.admin_protection_enabled) {
                    adminStatus.classList.remove('hidden');
                }
            } catch (error) {
                console.error('Failed to load config:', error);
            }
        });

        adminDialog.addEventListener('cancel', event => {
            event.preventDefault();
            cancelAdminModal();
        });
