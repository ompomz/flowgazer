// ヘッダー（旧 header.html）をこのファイル内に持ち、fetchなしで生成する
const headerHtml = `<style>
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"; line-height: 1.3; font-weight: normal; background-color: var(--bg, #f7f7f7); color: var(--text, #666); min-height: 100vh; }
.site-title { font-size: 1.25rem; color: #666; text-decoration: none; line-height: 1; position: fixed; top: 1rem; left: 1rem; z-index: 1000; }
.hamburger-button { background-color: rgba(0, 121, 107, 0.5); border: none; cursor: pointer; position: fixed; top: 1rem; right: 0.5rem; z-index: 1001; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 0px; width: 33px; height: 33px; border-radius: 50%; min-width: 33px; max-width: 33px; min-height: 33px; max-height: 33px; }
.hamburger-line { width: 17px; height: 6px; transform: scaleY(0.5); transform-origin: center; background-color: #e0f2f1; transition: transform 0.3s ease, opacity 0.3s ease; }
.hamburger-button.is-open .hamburger-line:nth-child(1) { transform: rotate(45deg) scaleY(0.5); position: absolute; }
.hamburger-button.is-open .hamburger-line:nth-child(2) { opacity: 0; }
.hamburger-button.is-open .hamburger-line:nth-child(3) { transform: rotate(-45deg) scaleY(0.5); position: absolute; }
.main-nav { position: fixed; top: 0; right: 0; height: 100%; background-color: rgba(247, 247, 247, 0.8); transform: translateX(100%); transition: transform 0.4s ease; z-index: 999; padding-top: 4.5rem; }
.main-nav.is-open { transform: translateX(0); }
.main-nav ul { list-style: none; padding: 0; margin: 0; }
.main-nav li { border-bottom: 0px solid #e2e8f0; }
.main-nav a { display: flex; flex-direction: column; padding: 0.5rem 1rem 0.55rem 1rem; color: #666; text-decoration: none; font-weight: normal; font-size: 1rem; transition: background-color 0.2s ease, color 0.2s ease; }
.main-nav a:hover { background-color: rgba(0, 0, 0, 0.1); color: #333; }
.main-nav a span { font-size: 0.8rem; color: #999; margin-top: 0.2rem; margin-left: 0.8rem; }
</style>
 <a href="#" class="site-title"></a>
 <button class="hamburger-button" aria-expanded="false" aria-controls="main-nav">
 <span class="hamburger-line"></span>
 <span class="hamburger-line"></span>
 <span class="hamburger-line"></span>
 </button>
<nav class="main-nav" id="main-nav">
<ul>
<li><a href="./whatsnostr.html">Nostrってなに？</a></li>
<li><a href="./">flowgazer<span>タイムライン</span></a></li>
<li><a href="https://ompomz.github.io/tweetsrecap/">tweets recap<span>過去の投稿</span></a></li>
<li><a href="./hpp.html">hex pubkey picker<span>kind:3 picker</span></a></li>
<li><a href="https://ompomz.github.io/wantpeekyou/">want peek you<span>kind:30000 editor</span></a></li>
<li><a href="https://ompomz.github.io/">ompomzlinks<span></span></a></li>
<li><a href="https://github.com/ompomz/" style="color:#777">View on GitHub<span></span></a></li>
</ul>
</nav>
<div class="page-content">
</div>`;

function loadHeader() {
    const containerId = 'header-placeholder';
    const container = document.getElementById(containerId);
    if (!container) {
        console.error(`Error: Element with id "${containerId}" not found.`);
        return;
    }
    container.innerHTML = headerHtml;
    setupHamburgerMenu();
}
function setupHamburgerMenu() {
    const hamburgerButton = document.querySelector('.hamburger-button');
    const navMenu = document.querySelector('.main-nav');
    if (hamburgerButton && navMenu) {
        hamburgerButton.addEventListener('click', () => {
            const isExpanded = hamburgerButton.getAttribute('aria-expanded') === 'true';
            hamburgerButton.setAttribute('aria-expanded', !isExpanded);
            hamburgerButton.classList.toggle('is-open');
            navMenu.classList.toggle('is-open');
        });
        document.addEventListener('click', (event) => {
            const isClickInsideMenu = hamburgerButton.contains(event.target) || navMenu.contains(event.target);
            if (!isClickInsideMenu && navMenu.classList.contains('is-open')) {
                hamburgerButton.setAttribute('aria-expanded', 'false');
                hamburgerButton.classList.remove('is-open');
                navMenu.classList.remove('is-open');
            }
        });
    }
}
document.addEventListener('DOMContentLoaded', loadHeader);
