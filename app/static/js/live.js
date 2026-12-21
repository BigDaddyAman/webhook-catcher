(() => {
    const list = document.querySelector('#logs, #webhook-list');
    const status = document.getElementById('update-status');
    const search = document.querySelector('input[name="search"]');
    const total = document.getElementById('total-count');
    let source;
    let timer;
    let watchdog;
    let retries = 0;
    let pending = false;
    let refreshTimer;
    let lastId = 0;

    function refresh() {
        pending = true;
        if (refreshTimer) return;
        refreshTimer = setTimeout(() => {
            refreshTimer = null;
            if (list.querySelector('[data-extra-page]')) return;
            if (list.querySelector('input[type="url"]:focus')) return;
            if (list.matches('.htmx-request') || list.querySelector('.htmx-request') ||
                search.matches('.htmx-request')) return;
            pending = false;
            htmx.trigger(list, 'refreshLogs');
        }, 150);
    }

    list.addEventListener('focusout', () => {
        if (pending) refresh();
    });

    document.addEventListener('htmx:afterRequest', event => {
        if (event.detail.target !== list) return;
        if (!event.detail.successful) pending = true;
        if (pending && event.detail.successful) refresh();
    });

    document.addEventListener('htmx:afterSwap', event => {
        if (event.detail.target !== list) return;
        const header = list.querySelector('[data-total]');
        if (total && header && !search.value.trim()) total.textContent = header.dataset.total;
        const newest = Number(list.querySelector('.webhook-item')?.dataset.id);
        if (lastId && newest > lastId && event.detail.elt === list &&
            !matchMedia('(prefers-reduced-motion: reduce)').matches) {
            for (const item of list.querySelectorAll('.webhook-item')) {
                if (Number(item.dataset.id) > lastId) {
                    item.animate([{ backgroundColor: 'rgba(59, 130, 246, 0.2)' },
                                  { backgroundColor: 'transparent' }], 1200);
                }
            }
        }
        lastId = newest || lastId;
    });

    function poll() {
        status.textContent = 'Polling every 10s';
        refresh();
        timer = setInterval(refresh, 10000);
    }

    function disconnected() {
        clearTimeout(watchdog);
        source.close();
        retries++;
        if (retries >= 5) return poll();
        status.textContent = 'Reconnecting…';
        timer = setTimeout(connect, 1000 * 2 ** (retries - 1));
    }

    function keepAlive() {
        clearTimeout(watchdog);
        watchdog = setTimeout(disconnected, 45000);
    }

    function connect() {
        if (!navigator.onLine) {
            status.textContent = 'Offline';
            return;
        }
        if (!window.EventSource) return poll();
        status.textContent = retries ? 'Reconnecting…' : 'Connecting…';
        source = new EventSource('/sse/webhooks');
        keepAlive();
        source.addEventListener('ready', () => {
            keepAlive();
            status.textContent = 'Live';
            refresh();
        });
        source.addEventListener('changed', () => {
            keepAlive();
            retries = 0;
            refresh();
        });
        source.addEventListener('ping', () => {
            keepAlive();
            retries = 0;
            if (pending) refresh();
        });
        source.onerror = disconnected;
    }

    function stop() {
        source?.close();
        clearTimeout(timer);
        clearTimeout(watchdog);
        clearTimeout(refreshTimer);
        refreshTimer = null;
    }

    window.addEventListener('offline', () => {
        stop();
        status.textContent = 'Offline';
    });
    window.addEventListener('online', () => {
        stop();
        retries = 0;
        connect();
    });
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', event => {
        if (event.persisted) connect();
    });
    connect();
})();
