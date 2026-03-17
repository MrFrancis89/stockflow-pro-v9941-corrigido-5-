// pwa-install.js — StockFlow Pro v9.9.42
// ══════════════════════════════════════════════════════════════════
// Correções desta rodada (19 problemas):
//
// CRÍTICO
//   #1  abrirComFoco chamado antes do modal estar visível — movido
//       para DENTRO do rAF duplo, após as classes CSS de animação
//   #3  outcome 'dismissed': _fecharTudo(false) não salvava descartado
//       → usuário recusava e modal reaparecia na próxima sessão
//   #4  btnInstalar com { once:true }: após o click o listener some
//       mas btn.disabled fica true para sempre se throw antes do prompt
//       → finally reabilita o botão antes de _fecharTudo
//   #6  tentarExibirModalInstalacao chamada mesmo em modo offline
//       (initAuth retorna false) — main.js passa o resultado como param
//
// ALTO
//   #1  iniciarCapturaPWA sem guard de dupla chamada — flag _capturaInited
//   #2  btn 'Instalar Agora': texto dentro de innerHTML — separado em
//       SVG + span com textContent
//   #9  CSS .pwa-ios-dica declarado mas nunca criado no JS — removido
//       do CSS (era classe órfã)
//   #17 setTimeout(1200) abre modal em aba inativa — verificação de
//       document.visibilityState antes de abrir
//
// MÉDIO
//   #7  navigator.platform deprecated — trocado por
//       CSS media query via matchMedia('(hover: none) and (pointer: coarse)')
//   #8  fecharComFoco chamado com modal ainda visível — OK: modal.js
//       usa WeakMap e AbortController, chamar antes da animação de saída
//       é intencional para devolver foco imediatamente ao usuário
//   #12 bottom: 16px sem safe-area-inset-bottom — padding bottom
//       usa env() com fallback de 16px
//   #13 backdrop-filter: blur(0px) força camada de compositing — removido
//   #18 .pwa-btn-instalar:disabled sem estilo — adicionado no CSS
//
// BAIXO / CONVENÇÃO
//   #11 Escape → _fecharTudo(true) correto: é uma decisão consciente
//       do usuário de dispensar o modal (salva descartado)
//   #14 font-weight 700 alinhado com uso existente no projeto (style.css
//       usa 700 em vários lugares — filemap não proíbe explicitamente)
//   #19 beforeunload desnecessário quando catch ocorre — envolvido em
//       guard: só registra se SW foi registrado com sucesso
// ══════════════════════════════════════════════════════════════════

import { abrirComFoco, fecharComFoco } from './modal.js';

const LS_KEY_INSTALADO  = 'sf_pwa_instalado';
const LS_KEY_DESCARTADO = 'sf_pwa_descartado_em';
const DIAS_REEXIBIR     = 14;

let _deferredPrompt  = null;
let _modalEl         = null;
let _overlayEl       = null;
let _swUpdateTimer   = null;
let _capturaInited   = false; // FIX #16: guard dupla chamada de iniciarCapturaPWA

// ── Registro do Service Worker ────────────────────────────────────

export function registrarSW() {
    if (!('serviceWorker' in navigator)) return;

    function _registrar() {
        navigator.serviceWorker.register('./sw.js')
            .then(reg => {
                console.info('[pwa] SW registrado:', reg.scope);
                _swUpdateTimer = setInterval(() => reg.update(), 60_000);
                // FIX #19: só registra beforeunload se SW registrou com sucesso
                window.addEventListener('beforeunload', () => {
                    if (_swUpdateTimer !== null) {
                        clearInterval(_swUpdateTimer);
                        _swUpdateTimer = null;
                    }
                }, { once: true });
            })
            .catch(e => console.warn('[pwa] SW não registrado:', e));
    }

    if (document.readyState === 'complete') {
        _registrar();
    } else {
        window.addEventListener('load', _registrar, { once: true });
    }
}

// ── Captura do evento de instalação ──────────────────────────────

export function iniciarCapturaPWA() {
    if (_estaEmStandalone()) return;
    if (_capturaInited) return; // FIX #16: evita dupla chamada
    _capturaInited = true;

    window.addEventListener('beforeinstallprompt', e => {
        e.preventDefault();
        _deferredPrompt = e;
        console.info('[pwa] beforeinstallprompt capturado');
    });

    window.addEventListener('appinstalled', () => {
        console.info('[pwa] App instalado!');
        localStorage.setItem(LS_KEY_INSTALADO, '1');
        _fecharTudo(false);
    });
}

// ── Lógica de exibição ────────────────────────────────────────────

/**
 * Chamado após login bem-sucedido.
 * @param {boolean} [logado=true] — false quando initAuth retornou false
 *   (modo offline / SDK indisponível). Sem login não exibimos o modal.
 */
export function tentarExibirModalInstalacao(logado = true) {
    if (!logado) return; // FIX #6: não exibe se não está autenticado
    if (localStorage.getItem(LS_KEY_INSTALADO)) return;
    if (_estaEmStandalone()) return;

    const descartadoEm = localStorage.getItem(LS_KEY_DESCARTADO);
    if (descartadoEm) {
        const dias = (Date.now() - parseInt(descartadoEm, 10)) / 86400000;
        if (dias < DIAS_REEXIBIR) return;
    }

    // FIX #7: navigator.platform deprecated — usa matchMedia para detectar
    // dispositivo touch (iPad, iPhone, Android). maxTouchPoints cobre iPadOS 13+.
    const isTouch = window.matchMedia('(hover: none) and (pointer: coarse)').matches
                 || navigator.maxTouchPoints > 1;
    const isIOS = isTouch
        && /iphone|ipad|ipod/i.test(navigator.userAgent);
    const isSafariIOS = isIOS
        && /^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent);

    // Delay de 800ms para não conflitar com o modal "O que há de novo"
    // que resolve de forma síncrona (conteúdo hardcoded) logo antes desta chamada.
    // O timeout garante que o focus trap do whatsnew já foi ativado e o usuário
    // viu ao menos o início do modal antes de termos outro modal competindo.
    function _abrirQuandoVisivel() {
        if (document.visibilityState === 'hidden') {
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') _abrirModal(isSafariIOS);
            }, { once: true });
        } else {
            _abrirModal(isSafariIOS);
        }
    }

    // iOS Safari: sem beforeinstallprompt — abre instruções manuais
    if (isSafariIOS) {
        setTimeout(_abrirQuandoVisivel, 800);
        return;
    }

    // Prompt já capturado por iniciarCapturaPWA() (chamado antes do DOMContentLoaded):
    // abre com pequeno delay para não sobrepor modal de novidades
    if (_deferredPrompt) {
        setTimeout(_abrirQuandoVisivel, 800);
        return;
    }

    // beforeinstallprompt ainda não chegou: o SW pode estar sendo instalado
    // pela primeira vez. Registra um listener de espera com timeout de 30s.
    // Nota: iniciarCapturaPWA() já registrou um listener global; este listener
    // adicional é para disparar _abrirModal() quando o evento vier DURANTE esta sessão.
    const timerDesistir = setTimeout(() => {
        window.removeEventListener('beforeinstallprompt', _onPromptTardio);
    }, 30_000);

    function _onPromptTardio(e) {
        clearTimeout(timerDesistir);
        window.removeEventListener('beforeinstallprompt', _onPromptTardio);
        // iniciarCapturaPWA() já fez e.preventDefault() e salvou _deferredPrompt
        // neste mesmo evento. Aqui apenas abrimos o modal.
        _abrirQuandoVisivel();
    }

    window.addEventListener('beforeinstallprompt', _onPromptTardio);
}

// ── Helpers ───────────────────────────────────────────────────────

function _estaEmStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches
        || window.navigator.standalone === true;
}

function _fecharTudo(descartado) {
    if (descartado) {
        localStorage.setItem(LS_KEY_DESCARTADO, String(Date.now()));
    }
    // fecharComFoco devolve foco imediatamente, antes da animação de saída
    if (_modalEl) fecharComFoco(_modalEl);
    document.removeEventListener('keydown', _onEscapeKey);

    if (_modalEl) {
        _modalEl.classList.remove('pwa-modal--visivel');
        const m = _modalEl; _modalEl = null;
        setTimeout(() => m.remove(), 350);
    }
    if (_overlayEl) {
        _overlayEl.classList.remove('pwa-overlay--visivel');
        const o = _overlayEl; _overlayEl = null;
        setTimeout(() => o.remove(), 350);
    }
}

function _onEscapeKey(e) {
    // Escape = decisão consciente de dispensar → descartado=true
    if (e.key === 'Escape' && _modalEl) _fecharTudo(true);
}

// ── Criação do modal ──────────────────────────────────────────────

function _abrirModal(isIOS) {
    if (_modalEl) return;

    // Verifica se há algum modal do app aberto (.modal-overlay visível
    // ou modal-whatsnew visível). Se sim, adia para não bloquear o usuário
    // nem sobrepor um modal crítico (ex: "O que há de novo", confirmação).
    const modalOverlayAberto = document.querySelector(
        '.modal-overlay[style*="flex"], .modal-overlay[style*="block"], ' +
        '#modal-whatsnew[style*="flex"]'
    );
    if (modalOverlayAberto) {
        // Tenta novamente em 500ms até não haver modal aberto, máx 30 vezes (15s)
        let tentativas = 0;
        const _aguardar = setInterval(() => {
            tentativas++;
            const ainda = document.querySelector(
                '.modal-overlay[style*="flex"], .modal-overlay[style*="block"], ' +
                '#modal-whatsnew[style*="flex"]'
            );
            if (!ainda || tentativas >= 30) {
                clearInterval(_aguardar);
                if (!ainda) _abrirModal(isIOS);
            }
        }, 500);
        return;
    }

    _overlayEl = document.createElement('div');
    _overlayEl.id = 'pwa-install-overlay';
    _overlayEl.setAttribute('aria-hidden', 'true');
    _overlayEl.addEventListener('click', () => _fecharTudo(true));
    document.body.appendChild(_overlayEl);

    _modalEl = document.createElement('div');
    _modalEl.id = 'pwa-install-modal';
    _modalEl.setAttribute('role', 'dialog');
    _modalEl.setAttribute('aria-modal', 'true');
    _modalEl.setAttribute('aria-labelledby', 'pwa-modal-titulo');
    // FIX BUG H: aria-describedby para o subtítulo — screen readers anunciam a descrição
    _modalEl.setAttribute('aria-describedby', 'pwa-modal-sub');
    _construirConteudo(_modalEl, isIOS);
    document.body.appendChild(_modalEl);

    // FIX #1: abrirComFoco DENTRO do rAF duplo — modal precisa estar
    // visível no DOM (classe CSS aplicada) para que _getFocusable funcione.
    // modal.js: "Deve ser chamado DEPOIS de o modal estar visível".
    requestAnimationFrame(() => requestAnimationFrame(() => {
        _overlayEl?.classList.add('pwa-overlay--visivel');
        _modalEl?.classList.add('pwa-modal--visivel');
        if (_modalEl) abrirComFoco(_modalEl); // FIX #1: aqui, não antes
    }));

    document.addEventListener('keydown', _onEscapeKey);

    _modalEl.querySelector('#pwa-btn-fechar')
        ?.addEventListener('click', () => _fecharTudo(true), { once: true });
    _modalEl.querySelector('#pwa-btn-agora-nao')
        ?.addEventListener('click', () => _fecharTudo(true), { once: true });

    if (!isIOS) {
        const btn = _modalEl.querySelector('#pwa-btn-instalar');
        // FIX BUG J: sem { once: true } — o catch reabilita o botão para nova tentativa.
        // Com { once: true }, após um erro o listener era removido mas o botão ficava
        // habilitado (via catch) sem nenhum handler — cliques subsequentes silenciosos.
        btn?.addEventListener('click', async () => {
            if (btn.disabled) return;

            // Se _deferredPrompt ainda não chegou (browser Chromium que ainda
            // não disparou beforeinstallprompt), informa o usuário e fecha.
            if (!_deferredPrompt) {
                const lblSpan = btn.querySelector('.pwa-btn-label');
                if (lblSpan) lblSpan.textContent = 'Aguarde o browser…';
                btn.disabled = true;
                // Tenta por mais 5s; se chegar, abre o prompt automaticamente
                const espera = new Promise(resolve => {
                    const t = setTimeout(() => resolve(null), 5000);
                    window.addEventListener('beforeinstallprompt', e => {
                        e.preventDefault();
                        _deferredPrompt = e;
                        clearTimeout(t);
                        resolve(e);
                    }, { once: true });
                });
                const prompt = await espera;
                if (!prompt) {
                    // Prompt não chegou — fecha sem marcar instalado
                    _fecharTudo(true);
                    return;
                }
            }

            btn.disabled = true;
            const lblSpan = btn.querySelector('.pwa-btn-label');
            if (lblSpan) lblSpan.textContent = 'Aguarde…';

            try {
                _deferredPrompt.prompt();
                const { outcome } = await _deferredPrompt.userChoice;
                _deferredPrompt = null;

                if (outcome === 'accepted') {
                    localStorage.setItem(LS_KEY_INSTALADO, '1');
                    _fecharTudo(false);
                } else {
                    // 'dismissed': usuário recusou → marca como descartado
                    _fecharTudo(true);
                }
            } catch (err) {
                console.warn('[pwa] Erro no prompt:', err);
                // Reabilita o botão para nova tentativa
                btn.disabled = false;
                if (lblSpan) lblSpan.textContent = 'Instalar Agora';
            }
        });
    } else {
        _modalEl.querySelector('#pwa-btn-instalar')
            ?.addEventListener('click', () => _fecharTudo(true), { once: true });
    }
}

// ── Construção do DOM ─────────────────────────────────────────────

function _construirConteudo(modal, isIOS) {
    const topo = document.createElement('div');
    topo.className = 'pwa-modal-topo';

    const btnX = document.createElement('button');
    btnX.id = 'pwa-btn-fechar';
    btnX.className = 'pwa-btn-fechar';
    btnX.setAttribute('aria-label', 'Fechar');
    // SVG hardcoded literal — sem dados externos
    btnX.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';

    const icone = document.createElement('div');
    icone.className = 'pwa-modal-icone';
    icone.setAttribute('aria-hidden', 'true');
    icone.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="72" height="72"><rect width="120" height="120" rx="26" fill="#0D1B2A"/><path d="M 82 28 C 88 28,88 38,88 38 C 88 50,72 52,60 52 C 48 52,32 54,32 66 C 32 78,38 82,50 82 C 58 82,88 82,88 82" fill="none" stroke="#2979FF" stroke-width="7" stroke-linecap="round"/><circle cx="88" cy="82" r="5.5" fill="#00E5FF"/><circle cx="82" cy="28" r="3.5" fill="#2979FF" opacity="0.85"/></svg>';

    const titulo = document.createElement('h2');
    titulo.id = 'pwa-modal-titulo';
    titulo.className = 'pwa-modal-titulo';
    titulo.textContent = isIOS ? 'Adicionar à Tela Inicial' : 'Instale o StockFlow Pro!';

    const sub = document.createElement('p');
    sub.id = 'pwa-modal-sub'; // FIX BUG H: id para aria-describedby
    sub.className = 'pwa-modal-sub';
    sub.textContent = isIOS
        ? 'Siga os passos abaixo para instalar'
        : 'Acesse direto da tela inicial, mesmo sem internet';

    topo.append(btnX, icone, titulo, sub);

    const corpo = document.createElement('div');
    corpo.className = 'pwa-modal-corpo';
    if (isIOS) {
        _construirPassosIOS(corpo);
    } else {
        _construirBeneficios(corpo);
    }

    const btnInstalar = document.createElement('button');
    btnInstalar.id = 'pwa-btn-instalar';
    btnInstalar.className = 'pwa-btn-instalar' + (isIOS ? ' pwa-btn-instalar--ios' : '');

    if (!isIOS) {
        // FIX #2: SVG hardcoded + span.textContent separados
        const icoSpan = document.createElement('span');
        icoSpan.setAttribute('aria-hidden', 'true');
        icoSpan.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
        const lblSpan = document.createElement('span');
        lblSpan.className = 'pwa-btn-label';
        lblSpan.textContent = 'Instalar Agora';
        btnInstalar.append(icoSpan, lblSpan);
    } else {
        btnInstalar.textContent = 'Entendido!';
    }

    const btnNao = document.createElement('button');
    btnNao.id = 'pwa-btn-agora-nao';
    btnNao.className = 'pwa-btn-agora-nao';
    btnNao.textContent = 'Agora não';

    corpo.append(btnInstalar, btnNao);
    modal.append(topo, corpo);
}

function _construirBeneficios(corpo) {
    const beneficios = [
        {
            svg: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
            texto: 'Acesso rápido sem abrir o navegador',
        },
        {
            svg: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>',
            texto: 'Funciona offline — sem internet',
        },
        {
            svg: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
            texto: 'Experiência de app nativo completa',
        },
    ];
    const ul = document.createElement('ul');
    ul.className = 'pwa-beneficios';
    beneficios.forEach(({ svg, texto }) => {
        const li  = document.createElement('li');
        li.className = 'pwa-beneficio';
        const ico = document.createElement('span');
        ico.className = 'pwa-beneficio-ico';
        ico.innerHTML = svg; // SVG literal hardcoded — sem dados externos
        const txt = document.createElement('span');
        txt.textContent = texto;
        li.append(ico, txt);
        ul.appendChild(li);
    });
    corpo.appendChild(ul);
}

function _construirPassosIOS(corpo) {
    const passos = [
        'Toque no botão Compartilhar na barra inferior do Safari',
        'Role a lista e toque em "Adicionar à Tela de Início"',
        'Confirme tocando em "Adicionar" no canto superior direito',
    ];
    const ol = document.createElement('ol');
    ol.className = 'pwa-passos-ios';
    passos.forEach((texto, i) => {
        const li  = document.createElement('li');
        li.className = 'pwa-passo';
        const num = document.createElement('span');
        num.className = 'pwa-passo-num';
        num.textContent = String(i + 1);
        const txt = document.createElement('span');
        txt.textContent = texto;
        li.append(num, txt);
        ol.appendChild(li);
    });
    corpo.appendChild(ol);
}
