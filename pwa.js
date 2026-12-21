let installPrompt;

const installInstructions = "No computador, use o menu do navegador e escolha Instalar aplicativo (no Edge: Aplicativos > Instalar este site como aplicativo). No Android, escolha Instalar aplicativo ou Adicionar à tela inicial. No iPhone ou iPad, abra no Safari e use Compartilhar > Adicionar à Tela de Início.";

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
});

window.addEventListener("appinstalled", () => {
  installPrompt = undefined;
  const button = document.getElementById("lmc-install-app");
  const help = document.getElementById("lmc-install-help");
  if (button) button.hidden = true;
  if (help) {
    help.textContent = "Aplicativo instalado.";
    help.hidden = false;
  }
});

document.addEventListener("click", async (event) => {
  const button = event.target instanceof Element ? event.target.closest("#lmc-install-app") : null;
  if (!button) return;
  const help = document.getElementById("lmc-install-help");
  if (!help) {
    console.error("Não foi possível mostrar as instruções de instalação.");
    return;
  }
  if (!installPrompt) {
    help.textContent = installInstructions;
    help.hidden = false;
    return;
  }

  const prompt = installPrompt;
  installPrompt = undefined;
  button.disabled = true;
  try {
    const result = await prompt.prompt();
    if (result?.outcome === "dismissed") {
      help.textContent = `Instalação cancelada. ${installInstructions}`;
      help.hidden = false;
    }
  } catch (error) {
    console.error("Não foi possível abrir a instalação do aplicativo:", error);
    help.textContent = installInstructions;
    help.hidden = false;
  } finally {
    button.disabled = false;
  }
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch((error) => {
    console.error("Não foi possível iniciar o aplicativo instalável:", error);
  });
}
