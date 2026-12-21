        document.addEventListener('DOMContentLoaded', function() {
            dayjs.extend(window.dayjs_plugin_relativeTime);
        });

        function toggleDarkMode() {
            const html = document.documentElement;
            html.classList.toggle('dark');
            document.body.classList.toggle('dark');
            localStorage.setItem('darkMode', html.classList.contains('dark'));
        }

        if (localStorage.getItem('darkMode') === 'true') {
            document.documentElement.classList.add('dark');
            document.body.classList.add('dark');
        }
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

                btn.innerHTML = '⏳ Sending...';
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
                btn.innerHTML = '✅ Sent!';
                btn.classList.remove('bg-blue-500', 'bg-red-500');
                btn.classList.add('bg-green-500');
                
            } catch (error) {
                console.error('Final replay error:', error);
                if (!error.status || error.status !== 401) {
                    btn.innerHTML = '❌ Failed!';
                    btn.classList.remove('bg-blue-500', 'bg-green-500');
                    btn.classList.add('bg-red-500');
                    alert(`Replay failed: ${error.message}`);
                }
            }
            
            setTimeout(() => {
                btn.disabled = false;
                btn.innerHTML = '🔄 Replay';
                btn.classList.remove('bg-green-500', 'bg-red-500');
                btn.classList.add('bg-blue-500', 'hover:bg-blue-600');
            }, 2000);
        };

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
                                alert('✅ Logs cleared successfully!');
                                window.location.reload();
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
                    window.location.reload();
                } else {
                    alert('❌ Clear failed: HTTP ' + response.status);
                }
                
            } catch (error) {
                console.error('Clear error:', error);
                alert('❌ Network error: ' + error.message);
            }
        };

        document.addEventListener('DOMContentLoaded', async function() {
            try {
                const response = await fetch('/config');
                const config = await response.json();
                
                const adminStatus = document.getElementById('admin-status');
                if (config.admin_protection_enabled) {
                    adminStatus.classList.remove('hidden');
                    adminStatus.classList.add('bg-yellow-100', 'text-yellow-800', 'dark:bg-yellow-900', 'dark:text-yellow-200');
                }
            } catch (error) {
                console.error('Failed to load config:', error);
            }
        });

        document.addEventListener('keydown', function(e) {
            if (e.key === 'Escape' && !document.getElementById('admin-modal').classList.contains('hidden')) {
                cancelAdminModal();
            }
            if (e.key === 'Enter' && !document.getElementById('admin-modal').classList.contains('hidden')) {
                submitAdminToken();
            }
        });
