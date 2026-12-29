# Anima Studio

A control page for [ComfyUI](https://github.com/comfyanonymous/ComfyUI) built for the Anima
models: prompts with lists and templates, a LoRA library, a detailer, inpaint, upscale and
more, on one page at `http://127.0.0.1:8188/anima-studio`. It queues graphs through the
ComfyUI API, so no ComfyUI tab has to be open.

![The generation page: prompt, settings, the picture and the gallery](docs/images/generate.en.webp)

Languages: English and Russian ([README по-русски](README.ru.md)). A language is added with one
file, see [docs/development.md](docs/development.md).

## Install

Put the folder into `ComfyUI/custom_nodes` (or install it from ComfyUI Manager when it is
listed there), install the one dependency with the Python of ComfyUI and restart ComfyUI:

```
<ComfyUI>/.venv/Scripts/python -m pip install -r requirements.txt
```

(`onnxruntime` is needed only for booru tags; everything else works without it.)

Open `/anima-studio`. If the Anima files are not there yet, the page says so and offers to
download them: the model, the text encoder and the VAE from the
[official repository](https://huggingface.co/circlestone-labs/Anima), about 5.6 GB together,
into the folders of ComfyUI. The same list is under **Settings → Components**.

## Pages

![Inpaint: paint over what should change](docs/images/inpaint.en.webp)

The bar on the left has sections; a name opens or shuts its pages, and several may stay open.

- **Generation**: prompt, size, seed, model, Turbo, presets, ControlNet, a grid of variants of
  one setting, samplers and schedulers among them. *Variation* keeps a picture you like and changes
  it a little: the seed stays and a second one is mixed in by the share you set. The detailer and upscale can run after every picture, and *Repeat* keeps
  generating.
  A picture is shown while it is drawn, refreshed every so many steps (10 by default, set in
  Settings), with a button that stops this one and lets the queue go on. The status tells how long
  each took.
  **Characters**: a card made on the Characters tab is put into the prompt, a box or the reference
  in one press.
  **Regional Prompter**: draw boxes and write what is in each; the detailer and the upscale that
  run after it keep to the boxes too. **Character reference**: draws the
  character of a picture, or two of two, in a new scene, by one of three node packs of your choice.
- **Scene**: place 3D mannequins and simple things, give each its own text, and the picture is drawn
  after them ([more below](#scene)).
- **Canvas**: one picture worked on in steps. Redraw what is painted (the mask can also be
  chosen by words), a rectangle or the whole picture, draw from a colour sketch (over a picture
  or on a white sheet), extend the frame, redraw faces and hands. Every step gives variants to
  choose from (discard them one at a time; they stay with their step after you keep one), with history and a before/after curtain. One variant or all of them can go to the gallery. Variants and steps are temporary files
  of ComfyUI and are gone after its restart: *Save* puts the picture into the gallery.
- **img2img**: a new picture over a ready one.
- **Detailer**: finds faces, hands or anything named and redraws each place in a large size.
- **Inpaint**: redraws what is painted over; a colour sketch can be painted and redrawn. The redraw size can
  be chosen, and the model can be shown the whole picture (on the canvas too).
- **Upscale**: enlarges a picture and redraws its details in tiled VAE passes.
- **Enhance prompt**: more of a prompt from a few tags, by TIPO (a few seconds, the image model stays
  loaded) or by Qwen3-VL (better sentences; slow on 16 GB of RAM, it pushes the image model out), or by Gemma 4
  (tags in the order of Anima and sentences; 9 GB, needs nearly all of a 12 GB card).
  The prompt stays as written and the additions follow it. Several variants can be asked for at once,
  and TIPO can add to the prompt before every generation.
- **Describe**: a prompt from a picture: booru tags or sentences.
- **From file**: reads the prompt and settings from a picture made by this page, ComfyUI,
  A1111/Forge, NovelAI, InvokeAI, SwarmUI or Fooocus.
- **Lists**: lists for prompt templates, and the check of a list.
- **Characters**: cards with the tags, LoRAs and picture of a character. The check of a list makes one of a
  line and its picture in one press.
- **Library** and **Compare**: your LoRAs with cards, downloads from Civitai, order, and
  comparing LoRAs by weights and prompts.
- **Settings**: language, blur of previews for adults, the live preview while drawing, the sound, the Civitai key, the files of
  the loaders, your own tags, the components, and switches for the pages and blocks you do not use.

The edges of the columns can be dragged; a double press gives the width back. Several tabs of
the studio share the settings. Ctrl+Enter starts the open page, Ctrl+V pastes a copied picture wherever one is chosen.

![The canvas: one picture worked on in steps](docs/images/canvas.en.webp)

## Scene

![The scene tab: three mannequins in a frame, each with its own text](docs/images/scene.en.webp)

A small 3D editor for pictures with several characters. Put mannequins on the floor and write for
each who it is, what it wears and what it does; the background has a text of its own. The picture
is drawn after the places, sizes and poses, up to the frame.

- Ready poses, joints that can be bent by hand, and your own saved poses. Figures turn and tip,
  the head and the eyes turn, the shoulders can be made wider or narrower.
- Boxes and balls for simple things.
- The camera looks from the front, the side, above or below.
- The frame is moved and pulled into any shape; one press frames the whole, to the knees, to the
  waist or a portrait.
- *Weight of the scheme* and *Hold the scheme up to* set how strictly the picture follows.
- Templates such as `{red|blue}` and your lists work in every text of the scene.

It needs the ComfyUI-Anima-LLLite nodes and `anima_regional_4335.safetensors` (51 MB, by
[toyxyz](https://huggingface.co/toyxyz/Anima_ControlNet-LLLite), non-commercial), which the studio
downloads from its list of components.

What the silhouette cannot show, such as a figure seen from the back, is said to the model in
words. Figures that cover each other much still run together, and a second seed is often worth it.

The scene also works with an Anima of 40 blocks (tried with Anima 2.9B preview): the studio moves
the weights, trained on 28 blocks, to their places. The other ControlNet uses are not adapted.

## What each feature needs

Only ComfyUI and the Anima files are required. A page or block that misses something says so.

The model files below, except the VACE weights and the describer, can be downloaded under
**Settings → Components**; node packs are installed in ComfyUI Manager.

| Feature | Needs |
| --- | --- |
| Sharper preview while drawing (off by default, makes generation slower) | `lighttaew2_1.safetensors` from [lightx2v/Autoencoders](https://huggingface.co/lightx2v/Autoencoders) in `models/vae_approx`. ComfyUI shows this preview dark and striped; the studio corrects it, for every such preview of ComfyUI |
| ControlNet | ComfyUI-Anima-LLLite nodes and Anima LLLite weights |
| Scene | ComfyUI-Anima-LLLite nodes and `anima_regional_4335.safetensors` from [toyxyz/Anima_ControlNet-LLLite](https://huggingface.co/toyxyz/Anima_ControlNet-LLLite) in `models/controlnet` (non-commercial) |
| Regional Prompter: rectangles with a text each, drawn inside them | nothing |
| Character reference | [ComfyUI-Anima-Ref-Adapter](https://github.com/ElectronGirl/ComfyUI-Anima-Ref-Adapter) nodes and `anima_ref_adapter_v2_r64.safetensors` from [ElectronGirl/anima-ref-adapter](https://huggingface.co/ElectronGirl/anima-ref-adapter) in `models/loras` (the weights are non-commercial) |
| Character reference by SnapRef, chosen in the block | [SnapRef](https://github.com/ArcAnima/SnapRef) nodes and `snapref_v3.safetensors` from [0ppxnhximxr/snapref-v3](https://huggingface.co/0ppxnhximxr/snapref-v3) in `models/loras` (the weights are non-commercial) |
| Character reference by Role Ref, chosen in the block, one character | the files of the [comfyui folder of Anima-Role-Ref-KV](https://huggingface.co/AnticPan/Anima-Role-Ref-KV/tree/main/comfyui) in `custom_nodes/anima-role-ref-kv` and `anima-role-ref-kv-v2.0.safetensors` from the same repository in `models/loras` (the weights are non-commercial) |
| Canvas: mask by words and redrawing of faces and hands | the SAM3 file of the detailer |
| Canvas: a sketch followed by its lines | an Anima LLLite ControlNet and the LLLite nodes |
| VACE ControlNet (experimental) | ComfyUI-Advanced-ControlNet with Anima VACE support (PineCookie's `fix/anima-vace-hardening` branch) and VACE weights, such as `TaihoC/Anima-ControlNet-VACE-Depth` or `khanghy1000/Anima-ControlNet-VACE-Canny` (the Canny weights are non-commercial) |
| Depth maps | Depth Anything 3 in `models/geometry_estimation` |
| Detailer | `sam3.1_multiplex_fp16.safetensors` from `Comfy-Org/sam3.1` in `models/checkpoints` |
| Guided inpaint | `anima-lllite-inpainting-v2.safetensors` from `kohya-ss/Anima-LLLite` and the LLLite nodes |
| Upscale model (optional) | any model in `models/upscale_models` |
| Prompt enhancer | TIPO ([KBlueLeaf/TIPO-200M-ft2](https://huggingface.co/KBlueLeaf/TIPO-200M-ft2), Kohaku License 1.0) in `models/prompt_enhancers`, or `qwen3vl_4b_fp8_scaled.safetensors` in `models/text_encoders`; both can be downloaded in Settings |
| Booru tags and tag completion | `onnxruntime` and a WD tagger folder in `models/taggers` with `model.onnx` and `selected_tags.csv`, such as `SmilingWolf/wd-eva02-large-tagger-v3` |
| Descriptions in sentences | a Qwen3-VL text encoder |

A run sent from the inpaint, the canvas or the detailer shows its live preview over the picture being
worked on there: the piece that is being redrawn.

Ctrl with the up and down arrows, or with the mouse wheel, changes the weight of the chosen words
of a prompt, as in ComfyUI: `(red fox:1.15)`. With nothing chosen the tag under the cursor is taken.

Your own tags for completion are typed in the settings or loaded from a `.txt` or `.csv` file; they need no tagger.

## LoRAs

![The LoRA library: cards with previews, folders and filters](docs/images/library.en.webp)

LoRAs are listed by the studio itself from the folders ComfyUI knows. Titles, trigger words,
strengths and previews are read from `name.metadata.json` and the picture beside each file, as
Lora Manager writes them. A LoRA with no base model written there takes it from its folder
(`Anima`, `Illustrious`, `Pony`). Lora Manager is not needed; if it stays installed, change a
LoRA in one of the two, not in both.

The library shows the folders as a tree. New ones are made under it, a card dragged onto a
folder moves there with its files, and an empty folder can be deleted.

A card shows what is known of a LoRA and changes it, and gives the examples from Civitai and
the studio's own pictures made with it. You can download by links (the versions are chosen,
every file is checked against its SHA256), fetch details by hash, find newer versions and
duplicates. Deleted LoRAs wait in `_anima_trash` and can be brought back. Nothing is asked of
Civitai until a button is pressed. The Civitai key is kept in `anima-studio-civitai.json` in
the ComfyUI user folder and is sent to Civitai only.

## Prompt templates

`{list name}` in a prompt becomes a random line of that list, `{red|blue}` one of the variants
written in place, `{{naruto|bleach}}` a line of one of those lists. Lines starting with `#` are
not picked. With a fixed seed the picks follow it, so a picture can be made again; with a random seed a choice
between fewer than ten is dealt like cards, so that none comes again before the rest had its turn. The starter lists
(characters of grown-ups only, artists, styles and so on) take their tags from
[Laxhar/noob-wiki](https://huggingface.co/datasets/Laxhar/noob-wiki) (Apache-2.0).

`{>list name}` takes the lines in order instead: each generation the next one, after the last the first again. To run
prompts from a file, load a `.txt` with one prompt a line on the **Lists** tab, press **Insert in order** and set the
number of runs. Under the prompt you see which line comes next and can change it. Only the Generation tab moves a list
on: reworking a picture does not use a line up.

## Where things are kept

| What | Where |
| --- | --- |
| Finished pictures, with their settings inside | `output/AnimaStudio*.png` |
| Deleted pictures | `output/_anima_trash` |
| Pictures given to the page | `input/anima-studio` |
| Presets, lists, favorites | `anima-studio-*.json` in the ComfyUI user folder |
| The rest of what the page remembers | the browser's local storage |

## Safety

The studio adds routes to ComfyUI that read and write files (deleting pictures and LoRAs,
downloading models). ComfyUI has no login. **Do not open ComfyUI to the network or the
internet** unless it is behind something that does: anyone who can reach it can use these
routes.

### From a phone

![The studio on a phone: generation, the LoRA library and inpaint](docs/images/phone.en.webp)

The page fits a narrow screen and shows one thing at a time. A bar at the bottom has four
buttons: **Create** (the pages and the settings of the one you are on), **Result** (the picture,
or the sheet of the canvas with its tools), **History** and **Queue**. The button to generate
stays above the bar in every pane, and a run that starts takes you to the result; a picture you
load into the inpaint or the detailer takes you to it as well. The cog at the top opens the
settings of the studio itself. Two fingers zoom and move the picture on the canvas, the inpaint and in
the viewer, and while words are chosen in a prompt two buttons make them heavier or lighter (the
touch version of Ctrl+arrows). To open it from a phone on the same Wi-Fi, start ComfyUI with
`--listen` and go to `http://<address of the computer>:8188/anima-studio`. Mind the warning
above: there is still no login, so do this only on a network you trust, or reach the computer
through a tunnel such as Tailscale.

**Step by step:** [opening the studio from a phone and over the internet](docs/remote-access.md)
(firewall, Tailscale, your own domain).

The routes of the studio answer only to a `Host` that is an address, `localhost`, a `.local` or
`.ts.net` name, or a name you list in the environment variable `ANIMA_STUDIO_HOSTS` (separated
by commas). This keeps a page of another site from reaching them by pointing its own name at
your computer. A body is taken only as JSON from the page of the studio itself.

## Licence

The code is under [GPL-3.0](LICENSE). The Anima models have their own, non-commercial licence;
read it in their repository before using the pictures commercially.
