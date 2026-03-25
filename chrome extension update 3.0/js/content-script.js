/**
 * Content Script - Injects sidebar into Binance pages
 */

(function() {
  'use strict';

  // Check if we're on a Binance trading page
  const isBinancePage = window.location.hostname.includes('binance.com');
  if (!isBinancePage) {
    console.log('Trade Executor: Not a Binance page, skipping injection');
    return;
  }

  // Prevent multiple injections
  if (document.getElementById('trade-executor-sidebar')) {
    console.log('Trade Executor: Sidebar already exists');
    return;
  }

  console.log('Trade Executor: Injecting sidebar...');

  // Storage keys for persistence
  const STORAGE_KEYS = {
    VISIBLE: 'trade_executor_visible',
    BTN_TOP: 'trade_executor_btn_top',
    BTN_LEFT: 'trade_executor_btn_left',
    MINIMIZED: 'trade_executor_minimized'
  };

  // Reference to toggle/show functions (will be set after injection)
  let toggleSidebarFunc = null;
  let showSidebarFunc = null;

  // Wait for page to be ready
  function injectSidebar() {
    // Create sidebar container
    const sidebar = document.createElement('div');
    sidebar.id = 'trade-executor-sidebar';
    
    // Create iframe to load the popup content
    const iframe = document.createElement('iframe');
    iframe.id = 'trade-executor-iframe';
    iframe.src = chrome.runtime.getURL('popup.html');
    iframe.allow = 'clipboard-read; clipboard-write';
    
    sidebar.appendChild(iframe);
    document.body.appendChild(sidebar);

    const toggleLogoSvg = `
      <svg class="trade-executor-toggle-logo" width="36" height="36" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect width="36" height="36" rx="8" fill="#131E2E"/>
        <path d="M18 4L30 10v8.5c0 6.2-5 12-12 13.5C11 30.5 6 24.7 6 18.5V10L18 4z" fill="#1F3048" stroke="#CCCFD4" stroke-width="0.8"/>
        <rect x="10.5" y="21" width="2.5" height="5.5" rx="0.7" fill="#5C86A3"/>
        <rect x="14.5" y="17.5" width="2.5" height="9" rx="0.7" fill="#5C86A3"/>
        <rect x="18.5" y="13.5" width="2.5" height="13" rx="0.7" fill="#5C86A3"/>
        <rect x="22.5" y="19" width="2.5" height="7.5" rx="0.7" fill="#5C86A3" opacity="0.7"/>
      </svg>
    `;

    // Add toggle button
    const toggleBtn = document.createElement('button');
    toggleBtn.id = 'trade-executor-toggle';
    toggleBtn.title = 'Toggle Trade Executor Pro (Drag to move)';
    document.body.appendChild(toggleBtn);

    function setToggleButtonClosed() {
      toggleBtn.innerHTML = toggleLogoSvg;
      toggleBtn.classList.remove('te-open');
    }

    function setToggleButtonOpen() {
      toggleBtn.textContent = '×';
      toggleBtn.classList.add('te-open');
    }

    setToggleButtonClosed();

    // Load saved state
    let isVisible = localStorage.getItem(STORAGE_KEYS.VISIBLE) === 'true';
    let isMinimized = localStorage.getItem(STORAGE_KEYS.MINIMIZED) === 'true';
    let btnTop = localStorage.getItem(STORAGE_KEYS.BTN_TOP) || '20px';
    let btnLeft = localStorage.getItem(STORAGE_KEYS.BTN_LEFT) || null;

    // Set initial position
    toggleBtn.style.top = btnTop;
    if (btnLeft) {
      toggleBtn.style.left = btnLeft;
      toggleBtn.style.right = 'auto';
    }

    // Apply saved state
    if (isMinimized) {
      // Minimized: hide both button and sidebar
      sidebar.style.transform = 'translateX(100%)';
      toggleBtn.classList.add('te-hidden');
      document.body.classList.remove('trade-executor-active');
    } else if (isVisible) {
      sidebar.style.transform = 'translateX(0)';
      setToggleButtonOpen();
      document.body.classList.add('trade-executor-active');
    } else {
      // Not minimized, not visible = sidebar closed but button visible
      setToggleButtonClosed();
    }

    // Drag functionality
    let isDragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let btnStartX = 0;
    let btnStartY = 0;
    let hasMoved = false;

    toggleBtn.addEventListener('mousedown', (e) => {
      isDragging = true;
      hasMoved = false;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      
      const rect = toggleBtn.getBoundingClientRect();
      btnStartX = rect.left;
      btnStartY = rect.top;
      
      toggleBtn.style.transition = 'none';
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      
      const deltaX = e.clientX - dragStartX;
      const deltaY = e.clientY - dragStartY;
      
      // Consider it a drag if moved more than 5px
      if (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5) {
        hasMoved = true;
      }
      
      let newLeft = btnStartX + deltaX;
      let newTop = btnStartY + deltaY;
      
      // Constrain to viewport bounds (with 50% of button visible minimum)
      const btnWidth = toggleBtn.offsetWidth;
      const btnHeight = toggleBtn.offsetHeight;
      const minVisible = Math.min(btnWidth, btnHeight) * 0.5;
      
      newLeft = Math.max(-btnWidth + minVisible, Math.min(window.innerWidth - minVisible, newLeft));
      newTop = Math.max(0, Math.min(window.innerHeight - btnHeight, newTop));
      
      toggleBtn.style.left = newLeft + 'px';
      toggleBtn.style.top = newTop + 'px';
      toggleBtn.style.right = 'auto';
    });

    document.addEventListener('mouseup', (e) => {
      if (isDragging) {
        isDragging = false;
        toggleBtn.style.transition = '';
        
        // Save position
        localStorage.setItem(STORAGE_KEYS.BTN_TOP, toggleBtn.style.top);
        localStorage.setItem(STORAGE_KEYS.BTN_LEFT, toggleBtn.style.left);
        
        // If not dragged, treat as click to toggle sidebar
        if (!hasMoved) {
          toggleSidebarPanel();
        }
      }
    });

    // Toggle sidebar panel only (button stays visible) - called from P button click
    function toggleSidebarPanel() {
      if (isVisible) {
        // Close sidebar, button stays, show shield logo
        isVisible = false;
        sidebar.style.transform = 'translateX(100%)';
        setToggleButtonClosed();
        document.body.classList.remove('trade-executor-active');
        localStorage.setItem(STORAGE_KEYS.VISIBLE, 'false');
      } else {
        // Open sidebar, show ×
        isVisible = true;
        isMinimized = false;
        sidebar.style.transform = 'translateX(0)';
        setToggleButtonOpen();
        document.body.classList.add('trade-executor-active');
        localStorage.setItem(STORAGE_KEYS.VISIBLE, 'true');
        localStorage.setItem(STORAGE_KEYS.MINIMIZED, 'false');
      }
    }

    // Toggle everything (button + sidebar) - called from Chrome extension icon
    function toggleSidebar() {
      if (isMinimized) {
        // Currently fully hidden, show everything
        showSidebar();
      } else {
        // Currently visible, minimize everything
        minimizeSidebar();
      }
    }

    // Minimize: hides both the P button and the sidebar window
    function minimizeSidebar() {
      isVisible = false;
      isMinimized = true;
      sidebar.style.transform = 'translateX(100%)';
      toggleBtn.classList.add('te-hidden');
      document.body.classList.remove('trade-executor-active');
      localStorage.setItem(STORAGE_KEYS.VISIBLE, 'false');
      localStorage.setItem(STORAGE_KEYS.MINIMIZED, 'true');
    }

    // Show: restores P button and opens sidebar (called from Chrome extension icon click)
    function showSidebar() {
      isVisible = true;
      isMinimized = false;
      toggleBtn.classList.remove('te-hidden');
      setToggleButtonOpen();
      sidebar.style.transform = 'translateX(0)';
      document.body.classList.add('trade-executor-active');
      localStorage.setItem(STORAGE_KEYS.VISIBLE, 'true');
      localStorage.setItem(STORAGE_KEYS.MINIMIZED, 'false');
    }

    // Expose functions for message listener
    toggleSidebarFunc = toggleSidebar;
    showSidebarFunc = showSidebar;

    console.log('Trade Executor: Sidebar injected successfully!');
  }

  // Inject styles immediately
  const style = document.createElement('style');
  style.id = 'trade-executor-styles';
  style.textContent = `
    #trade-executor-sidebar {
      position: fixed !important;
      top: 64px !important;
      right: 0 !important;
      width: 320px !important;
      height: calc(100vh - 64px) !important;
      z-index: 999999 !important;
      background: #0b0e11 !important;
      box-shadow: -2px 0 10px rgba(0, 0, 0, 0.5) !important;
      transition: transform 0.3s ease !important;
      border-left: 1px solid #2b3139 !important;
      display: block !important;
      transform: translateX(100%);
    }

    #trade-executor-iframe {
      width: 100% !important;
      height: 100% !important;
      border: none !important;
      background: #0b0e11 !important;
      display: block !important;
    }

    #trade-executor-toggle {
      position: fixed !important;
      top: 20px !important;
      right: 10px !important;
      width: 40px !important;
      height: 40px !important;
      background: transparent !important;
      color: #0b0e11 !important;
      border: none !important;
      border-radius: 8px !important;
      cursor: grab !important;
      font-size: 24px !important;
      font-weight: bold !important;
      z-index: 1000000 !important;
      transition: transform 0.2s ease, opacity 0.2s ease, background 0.2s ease, box-shadow 0.2s ease !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      font-family: Arial, sans-serif !important;
      user-select: none !important;
      -webkit-user-select: none !important;
      padding: 0 !important;
    }

    #trade-executor-toggle:hover {
      opacity: 0.92 !important;
    }

    #trade-executor-toggle:active {
      cursor: grabbing !important;
      transform: scale(0.95) !important;
    }

    #trade-executor-toggle.te-open {
      background: #f0b90b !important;
      border-radius: 8px !important;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3) !important;
    }

    #trade-executor-toggle.te-open:hover {
      background: #d4a20a !important;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4) !important;
      opacity: 1 !important;
    }

    #trade-executor-toggle .trade-executor-toggle-logo {
      width: 36px !important;
      height: 36px !important;
      display: block !important;
      border-radius: 8px !important;
      box-shadow: 0 0 0 1.5px #64b5f6 !important;
      pointer-events: none !important;
    }

    #trade-executor-toggle.te-hidden {
      display: none !important;
    }
  `;
  document.head.appendChild(style);

  // Inject when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectSidebar);
  } else {
    // Small delay to ensure page elements are loaded
    setTimeout(injectSidebar, 500);
  }

  // Listen for messages from background script
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'toggleSidebar') {
      if (toggleSidebarFunc) {
        toggleSidebarFunc();
        sendResponse({ success: true });
      } else {
        sendResponse({ success: false, error: 'Sidebar not initialized' });
      }
      return true;
    }
    if (request.action === 'showSidebar') {
      if (showSidebarFunc) {
        showSidebarFunc();
        sendResponse({ success: true });
      } else {
        sendResponse({ success: false, error: 'Sidebar not initialized' });
      }
      return true;
    }
  });
})();
