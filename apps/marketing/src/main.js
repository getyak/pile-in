import "./style.css";
import "./language.js";

const primary = document.querySelector(".primary");
if (/iPhone|iPod/.test(navigator.userAgent)) {
  primary.href = primary.dataset.ios;
  primary.textContent = "iPhone · TestFlight";
} else if (!/Mac/.test(navigator.platform) || navigator.maxTouchPoints > 1) {
  primary.href = primary.dataset.web;
  primary.textContent = primary.dataset.webLabel;
}

const film = document.querySelector("video");
document.querySelector(".play").addEventListener("click", () => {
  film.play().catch(() => film.focus());
});
