for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const source = document.getElementById(button.dataset.copy);
    let ok = true;
    try { await navigator.clipboard.writeText(source.textContent); }
    catch {
      const selection = getSelection();
      selection.selectAllChildren(source);
      ok = document.execCommand('copy');
    }
    button.textContent = ok ? 'Copied' : 'Selected';
    setTimeout(() => { button.textContent = 'Copy'; }, 1800);
  });
}
