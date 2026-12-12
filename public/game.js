const button = document.querySelector('[data-share-url]');

if (button) {
  const originalLabel = button.textContent;
  let resetTimer;

  const showCopied = () => {
    button.textContent = 'Link copied!';
    button.classList.add('is-copied');
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      button.textContent = originalLabel;
      button.classList.remove('is-copied');
    }, 2600);
  };

  button.addEventListener('click', async () => {
    const shareUrl = button.dataset.shareUrl || window.location.href;

    try {
      if (navigator.share) {
        await navigator.share({
          title: document.title,
          text: document.querySelector('h1')?.textContent || document.title,
          url: shareUrl,
        });
        return;
      }

      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        showCopied();
        return;
      }

      window.prompt('Copy this link:', shareUrl);
    } catch (error) {
      if (error.name !== 'AbortError') {
        window.prompt('Copy this link:', shareUrl);
      }
    }
  });
}
