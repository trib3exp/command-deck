/* The look is pre-rendered hardware art (img/, built by render/render.py) laid under the controls by index.html.
   Nothing is painted at run time; this only fetches both orientations early so turning the phone never flashes bare. */
(function () {
  let done = false;
  window.T3Skin = { paint() { if (done) return; done = true; ['chassis_land', 'chassis_up', 'mixer', 'deck_a', 'deck_b'].forEach(n => { new Image().src = 'img/' + n + '.webp'; }); } };
})();
