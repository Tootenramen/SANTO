// ===== the SANTO identity: the jewel, the name and "Light in. Color out." =====
// Reference: the Director's SANTO page (docs/design/santo-page/). Everything is served by this server; nothing is fetched
// from anywhere else. The jewel is decoration: hidden from assistive technology, a still picture when motion is reduced,
// and if its files are not there the screen is the same screen on plain ground.

const wantsStill = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);

function jewelStill() {
  const img = h("img", { class: "jewel-art", src: "/brand/poster.jpg", alt: "", width: "960", height: "540" });
  img.addEventListener("error", () => img.remove());
  return img;
}
function jewel(cls) {
  const stage = h("div", { class: "jewel-stage" + (cls ? " " + cls : ""), "aria-hidden": "true" });
  if (wantsStill()) { stage.append(jewelStill()); return stage; }
  const video = h("video", { class: "jewel-art", src: "/brand/jewel.mp4", poster: "/brand/poster.jpg", loop: true, playsinline: true, autoplay: true, preload: "auto", tabindex: "-1" });
  video.muted = true; // the property, set before play: browsers only autoplay a muted video
  video.addEventListener("error", () => video.replaceWith(jewelStill()));
  stage.append(video);
  return stage;
}

// "Light in. Color out." The colour wave is on the word "Color" and nowhere else.
const tagline = (tag = "h1") => h(tag, { class: "tagline" }, "Light in.", h("br"), h("em", null, "Color"), " out.");
const eyebrow = (text) => h("p", { class: "eyebrow mono" }, text);
