# MultiSynth Modules — Real MIDI Rebuild Contract

This file is the musician-facing rebuild contract and status ledger for the active registered module roster plus explicitly approved planned modules.

The authoritative runtime roster is `app/src/main/assets/module-manifest.js`. Historical or retired modules do not belong in this file merely because they still exist in Git history. Approved planned modules remain here until they are instantiated and registered.

## Hard architecture rules

- MultiSynth is a real-MIDI instrument and modular audio workstation.
- Carrier is audio. MIDI is musical control/performance. Clock/transport use real MIDI realtime semantics.
- Use standard MIDI messages wherever they exist: Note On/Off + velocity, Pitch Bend, Channel/Poly Pressure, Program Change, CC64 sustain, CC7 level, CC10 pan, CC11 expression, F8 clock, FA Start, FB Continue, FC Stop, and standard channel-mode messages where appropriate.
- A UI control and its MIDI mapping address the same authoritative module state.
- No fake CV packet, generic trigger packet, or private MIDI-like substitute may replace a standard MIDI message.
- `PatchTransport` is the only internal timing authority. Timing-aware modules derive scheduling from the shared transport rather than private timers.
- Modules consume canonical controls/prefabs. They do not recreate canonical physical controls or their interaction.
- Reuse established module software patterns wherever applicable: state shape, MIDI/event flow, timing/scheduling, lifecycle, persistence, editor/runtime separation, canonical controls, and smoke coverage.
- A module is COMPLETE only when its rebuilt behavior has relevant smoke coverage and the full CI/build is green.

## Active registered roster

This is the complete current registered module list:

1. Live Wire
2. Father Time
3. Whitman Sampler
4. Time Bandits
5. Gene Sequencer
6. Rearranger
6. The Chopper
7. Sample Surgery
8. Sample Library
9. Big Deal
10. Big Mouth
11. Grain Liqour
12. Been Served
13. Garage Band
14. Master of Levels
15. Alchemy Mixer
16. +1 Splitter
17. +1 Merger
18. Denzel's Equalizer
19. Echo Canyon
20. Control Freak
21. LOWRIDER LFO
22. Unstable Diffusion
23. Keyless88
24. TEST MODULE
25. PureSynth
26. QuadSynth
27. Hook and Ladder
28. No Quarter
29. Randrone
30. Hookworm
31. Tapeworm
32. Tail Gator
33. MIDIchlorian
34. Bluetooth Output

The former Pulsynth, SinLadder, Razorback, Stinger, and LadderSynth family is retired. Hook and Ladder replaces that fixed ladder family with a generalized dynamically expanding operator ladder.

## Rebuild status

### COMPLETE

- Father Time
- Whitman Sampler
- Time Bandits
- Gene Sequencer
- The Chopper
- PureSynth
- QuadSynth
- Hook and Ladder
- Control Freak
- Echo Canyon
- LOWRIDER LFO
- Unstable Diffusion
- Keyless88
- No Quarter
- Randrone
- Hookworm
- Tapeworm
- Tail Gator
- MIDIchlorian
- Bluetooth Output

Each COMPLETE module above has real-MIDI behavior, complete CC mappings, the required
MIDI IN/OUT graph jacks, UI/external-MIDI state parity, shared-transport timing where
applicable, persistence and lifecycle cleanup, its own behavioral smoke in `tools/`, and
a green full CI run.

### REMAINING MIDI REBUILD MODULES — AUTHORITATIVE

- None.

The authoritative remaining set is empty. `TEST MODULE` remains the development harness
and `Gene Sequencer` is now a registered, complete dual-generator module; neither is a
remaining rebuild target.

`TEST MODULE` is the canonical development/control verification harness rather than a production-module rebuild target.

## Mandatory rebuild sequence

For each production module:

1. Define exactly what it is from the musician's point of view.
2. Confirm the smallest complete feature set.
3. Assign canonical controls/prefabs to every user-facing feature.
4. Define exact real MIDI input/output behavior and CC mappings.
5. Rebuild or align runtime behavior using the established software patterns.
6. Ensure UI and MIDI write the same persistent state.
7. Verify timing against `PatchTransport` when applicable.
8. Verify persistence, active-state application, cleanup and panic/lifecycle behavior.
9. Add or update behavioral smoke coverage.
10. Run full CI/build and fix failures before marking COMPLETE.

## Module contracts

### Live Wire
External/network audio acquisition and performance deck. Real MIDI controls playback, cueing, loop/speed/level and performance actions; synchronized behavior follows shared realtime transport.

### Father Time — COMPLETE
Visible master-clock panel and physical MIDI realtime bridge. Owns BPM presentation and F8/FA/FB/FC hardware bridge behavior without becoming a second timing authority.

### Whitman Sampler — COMPLETE
Sixteen-slot sampler with 32-step sequencing. Notes 36–51 address slots with velocity. Manual play, external MIDI and internal sequencing converge on the same real MIDI note path. Internal sequencing uses scheduled shared-transport pulses.

### Time Bandits — COMPLETE
Sixteen-voice, 32-step drum machine. Notes 36–51 address drum voices with velocity. Ratchets and pattern playback emit real Note On/Off events through the same receiver path used by external MIDI.

### Rearranger
Section/song arranger and synchronized launcher. Uses real MIDI notes/CC/program/transport to command participating modules and follows the shared transport for quantized launches.

### Gene Sequencer — COMPLETE
Dual note generator: a polyphonic pattern sequencer and an independently clocked arpeggiator in one module. They are separate generators with separate patterns, tempo, subdivision, length, direction, swing, quantization, latch/retrigger and transport state; neither requires the other to run.

The module exposes two independent MIDI output jacks. **SEQ OUT** carries programmed and recorded sequencer events, **ARP OUT** carries generated arpeggiator events, and each can be patched to a different MIDI consumer or both to the same one. MIDI IN accepts real Note On/Off performance for recording and for the keyboard interaction modes (independent, trigger, transpose, chord-relative).

One MIDI OUT ref is the existing single-jack `midi-out`; additional outputs use `moduleMidiOutput(id, n)` and route only the events emitted on that port. The graph refuses no MIDI fan-out for these jacks: a MIDI OUT may feed several consumers, while a MIDI IN still accepts one cable.

Patterns are polyphonic note lists (`pitch`, `degree`, `velocity`, `start`, `duration`) on a 24-PPQN tick grid, so chords, rests, overlapping notes, sustained notes, ties and off-grid notes are all representable. Notes are scheduled from `PatchTransport.subscribeScheduledPulse`; each generator advances its own musical position at its own BPM ratio, so a 120 BPM 16-step sequence and a 90 BPM 5-step arpeggio run simultaneously without a private scheduler. Swing offsets the second half of each step without rewriting note data.

Editing: a step editor (notes, chords, velocity, length) and a piano roll (tap to add, drag to move, right-edge drag to resize), selection, deletion, duplication, per-note length and velocity, optional editor snapping, plus pattern create/duplicate/prev/next. The arpeggiator's custom pattern is edited in the same piano roll using chord-degree rows.

Recording: replace, overdub, step and loop recording capture pitch, velocity, start and duration. Input quantization aligns recorded starts (and, when enabled, lengths) while preserving the original timing in `rawStart`/`rawDuration`; playback quantization and duration quantization are independent and non-destructive, and UNQUANTIZE restores the performance.

Everything is persisted automatically: patterns, pattern names, active pattern, both generator tempos, subdivisions, time signatures, swing, direction, loop mode, quantization settings, keyboard interaction, latch/retrigger, octaves, gate, velocity and editor state. Every edit writes through `Engine.setModuleState`; recording and latch changes sync back through `syncModuleState`. Smoke: `tools/gene-sequencer-midi-smoke.mjs` (dual-port routing, polyphony, independent tempo/pattern, transport stop, quantized recording, persistence).

### The Chopper — COMPLETE
PCM chopping utility. It loads recorded samples from the PCM library and can record either microphone audio or incoming Carrier audio. Its existing automatic slicing behavior is preserved: chop boundaries are found from the current high-frequency/envelope-change analysis, with manual waveform cut editing available afterward.

The Chopper is not a MIDI performance instrument and does not expose MIDI IN or MIDI OUT graph jacks. MIDI support is host-targeted control of the utility's existing actions rather than a new playback path: CC16 controls auto sensitivity, CC17 triggers AUTO FIND SAMPLES, CC18 clears cuts, CC19 saves chops, CC20 saves the whole source, CC21 gates microphone recording, and CC22 gates Carrier/input recording.

Functional behavior is complete and the dedicated appearance/polish pass is done: the waveform
monitor is a shared module bank instead of bespoke screen chrome, the panel palette is a single
set of module-owned `--chopper-*` properties, AUTO SENSITIVITY uses the canonical knob with its
lock path instead of a hand-rolled drag, external state (CC16/restore) now repaints the same
visible knob and buttons, and the wave monitor scales on phone heights instead of a fixed
190px. No canonical control was changed.

### Sample Surgery
Sample editor for trimming, boundaries, gain, audition and processing. MIDI controls the same editor state/actions as the front panel; audition uses real note semantics where applicable.

### Sample Library
Shared storage/organization surface for sample assets. MIDI may navigate/select/preview performance-safe functions without inventing a private control protocol.

### Big Deal
Granular sample/deal instrument. Real notes play generated material with velocity; pitch bend, modulation, expression and explicit CC mappings address granular state.

### Big Mouth
Formant/vocal-shape processor for incoming Carrier audio. Real MIDI controls formant depth, shift, smoothing, speed, freeze/loop and mix.

### Grain Liqour
Playable granular instrument. Real Note On/Off + velocity, Pitch Bend, CC1, CC11, CC64 and explicit granular CC mappings control voices and grain state.

### Been Served
Carrier envelope generator. Carrier audio is multiplied by a MIDI-gated ADSR envelope; it is not a synth voice and does not generate its own carrier. Note On starts the envelope and velocity sets the envelope peak. Note Off releases it unless CC64 sustain pedal is holding the note. CC11 controls expression after the ADSR stage. Standard MIDI Sound Controllers are used where they exist: CC73 Attack Time, CC75 Decay Time, and CC72 Release Time. Sustain level has no standard MIDI controller, so it uses the module-specific CC16 rather than repurposing a defined standard CC. All Notes Off / All Sound Off clear held and sustained state.

### Garage Band
Three-band Carrier processor. Band frequency/Q/level/mute plus overall mix/bypass are real-MIDI addressable.

### Master of Levels
Terminal gain/drive/saturation stage. CC7/CC11 and explicit drive/mute mappings control final level behavior; channel-mode silence semantics apply where appropriate.

### Alchemy Mixer
Dynamic multi-input performance mixer. Channel level/pan/mute/solo and master state are MIDI-addressable; scenes may use Program Change.

### +1 Splitter
Used-plus-one Carrier splitter. One source expands to independently controllable outputs; output level/mute state is MIDI-addressable.

### +1 Merger
Used-plus-one Carrier merger. Multiple active inputs combine into one controllable output; input/master level, mute and solo state is MIDI-addressable.

### Denzel's Equalizer
Carrier EQ processor. Exposed band gain/frequency/Q, bypass and expression are controlled by explicit real MIDI mappings.

### Echo Canyon — COMPLETE
Delay processor with free and synchronized operation. Carrier in/out. MIDI IN receives
CC7 level, CC11 expression, CC16 wetness (CENOTE ↔ DESERT), CC17 openness (CAVE ↔ CANYON),
CC18 distance and CC19 reflections; Note On and CC64 are not consumed. Synchronized delay
times derive from the shared 24-PPQN `PatchTransport` pulse stream through a division
selector (1/1–1/32) rather than a module timer; free mode ignores transport tempo. The
previous private `setInterval` water animation is gone—the same subscription drives it.
State (acoustic fields, sync/division, level/expression) persists and `destroy` releases
the subscription. Smoke: `tools/echo-canyon-midi-smoke.mjs`.

### Control Freak — COMPLETE
Dedicated real-MIDI controller surface and the deliberate hardware MIDI liaison. Hardware
MIDI enters here, its mapped controls become normal MIDI, and its MIDI OUT can be patched
to any MIDI consumer—nothing is broadcast patch-wide. Generates real Note On/Off (pads
36–51 with velocity), CC, Pitch Bend (14-bit), Channel Pressure, Sustain (CC64) and
Program Change. Mapped controls: CC1 mod, CC11 expression, CC12/13 XY, CC16–23 knobs,
CC24–31 faders, CC64 sustain, CC74 ribbon. CC120/123 panic clears held/sustained pads and
emits All Notes Off on its patched routes. It is a generator, not a note-input module, so
it declares no `noteInput` capability. Smoke: `tools/control-freak-midi-smoke.mjs`.

### LOWRIDER LFO — COMPLETE
Ultra-wide (1/60 Hz–20 kHz) MIDI modulation generator. Carrier output is unchanged; MIDI
OUT emits a configured real message—CC (0–127, centred 64), Pitch Bend (14-bit) or Channel
Pressure—only over patched MIDI routes, at most ~30 messages/second. Synchronized phase and
rate derive from `PatchTransport.subscribeScheduledPulse` lookahead (division 1/1–1/32);
free mode uses the Hz rate. MIDI IN: CC76 rate, CC77 depth, CC16 offset, CC120/123 panic.
The retired `cv()` hook is removed. Smoke: `tools/lowrider-lfo-midi-smoke.mjs`.

### Unstable Diffusion — COMPLETE
Experimental playable instrument/processor. Carrier in/out, live-noise/jack equal-power
carrier mix and hold-record-to-PCM are unchanged. Real performance semantics: Note On/Off
with velocity gating a voice and retuning the resonant bank, Pitch Bend retuning active
voices, CC1 modulation, CC7 level, CC11 expression, CC64 sustain, CC16–25 for the ten
diffusion parameters, CC26 record gate, CC120/123 panic. State persists without transient
recording/voice fields. Smoke: `tools/unstable-diffusion-midi-smoke.mjs`.

### Keyless88 — COMPLETE
Alternative continuous performance surface (A0–C8, X pitch, Y amplitude, glide, in/out
level, upstream Carrier plus sine fallback) with conventional real-MIDI semantics—the
physical interface adds no private protocol. Note On sets pitch and velocity-derived
amplitude with last-note priority; Note Off never hard-stops the continuous source.
MIDI IN: Pitch Bend, CC1 modulation, CC5 portamento, CC7 output level, CC11 expression,
CC120/123 All Notes Off; CC64 is deliberately refused because there is no envelope. MIDI
OUT emits touch-originated Note On/Off and Pitch Bend only over patched routes. Smoke:
`tools/keyless88-midi-smoke.mjs`.

### No Quarter — COMPLETE
Electric-piano-style polyphonic instrument with a Rhodes tine/tone-bar voice model in the
shared DSP layer. Note On/Off with velocity, Pitch Bend retuning active voices, CC1
modulation, CC7 level, CC11 expression, CC64 sustain and its character parameters:
CC16 sustain level, CC17 clean, CC18 bell, CC19 bark, CC20 noise, CC21–26 crackle family,
CC27 carrier, CC71 haunt, CC72 release, CC73 attack, CC74 brightness (inverse darkness),
CC75 decay, CC76 current, CC77 water, CC120/123 panic. CC70 is no longer repurposed. The
faceplate now reads `ModuleContract` instead of the retired Module Builder catalog, so its
ADSR and character knobs actually mount. Smoke: `tools/no-quarter-midi-smoke.mjs`.

### TEST MODULE
Canonical control and MIDI verification harness. Exercises real shared controls, gestures, bindings and legitimate MIDI message types. It is not a production instrument.

### PureSynth — COMPLETE
Reference conventional synth voice. Real Note On/Off + velocity, Pitch Bend, modulation, expression, sustain, envelope and waveform/shape control provide the baseline instrument contract.

### QuadSynth — COMPLETE
Layered synth voice using the current Quad engine choices. Real MIDI performance, sustain, expression, pitch and component/shared controls use the same module state as the UI.

### Hook and Ladder — COMPLETE
Dynamic +1 serial operator-ladder synth and the active replacement for the retired fixed ladder family.

Source 1 is always active. The module always exposes one inactive next rung. Activating the current last rung creates another inactive rung, so the chain grows only as used.

Each active rung receives the accumulated output from the previous rung and combines its own waveform/source with that signal using its selected operator. Current operator vocabulary includes additive, subtractive, multiply/ring-style, AM and FM behavior. Each rung owns its source type/shape, phase, octave, detune, amount and operator state.

Real MIDI performance follows the established synth-family pattern: Note On/Off + velocity, Pitch Bend, CC1 modulation, CC7 level, CC11 expression, CC64 sustain, ADSR controls and Program Change/state persistence. Dynamic rung state must persist and live changes must apply to active voices without rebuilding the patch graph.

Feature behavior is COMPLETE and the UI cleanup/polish pass is done: enumerated rung knobs now
display the selected value's name (OPERATOR reads ADD / SUBTRACT / MULTIPLY / AM / FM, WAVE reads
SINE / PULSE / RAZOR / STINGER, OCTAVE reads the signed octave) instead of the numeric index, and
the rung controls repaint from `multisynth-state-sync` when a rung changes or external state
(MIDI/restore) moves them. The change is composition-only; canonical controls and rung state are
untouched.

### Randrone — COMPLETE
Generative drone instrument. When a Carrier is patched it randomizes the carrier; otherwise
it generates events, and both paths follow the shared 24-PPQN transport through
`subscribeScheduledPulse` division lookahead. Note On produces exactly one random event with
velocity shaping; Note Off is consumed. MIDI IN: Pitch Bend (±2 octaves on generated
material), CC1 chaos, CC7 level, CC11 expression, CC16 activity, CC17 density, CC18 length,
CC19 pitch, CC20 bright, CC21 noise, CC22 drift, CC23 probability, CC120/123 panic. CC64 is
refused—random events have no envelope to sustain. Smoke: `tools/randrone-midi-smoke.mjs`.

### Hookworm — COMPLETE
Live granular echo/loop processor (worklet engine, mic capture, segment length, repeats,
stretch↔tile, segment speed, input level). Added real-MIDI-addressable record/loop gate,
grain density, feedback, reverse and mix. MIDI IN: CC7 mix, CC11 input level, CC16 segment
length, CC17 repeats, CC18 stretch blend, CC19 segment speed, CC20 grain density, CC21
feedback (CC1 aliased), CC22 loop gate, CC23 reverse, CC120/123 panic (clear loop, close
gate). Synchronized grain boundaries derive from `subscribeScheduledPulse` and are posted to
the worklet as transport-derived segment lengths; free mode keeps the ms length. The
stretch ribbon no longer calls `NodeAudioGraph.rebuild()` during movement. Smoke:
`tools/hookworm-midi-smoke.mjs`.

### Tapeworm — COMPLETE
Literal continuously cycling tape-loop machine: motor speed, 1–10 s revolution, record and
playback heads sharing speed, falloff, mic capture. Added tape transport state (play,
record, reverse, feedback, mix, clear) implemented in the worklet. MIDI IN: CC7 output
level, CC11 input level, CC16 falloff, CC17 feedback, CC18 mix, CC19 reverse, CC20 record
gate, CC21 play, CC22 clear, CC120/123 panic (stop recording); CC64 refused. Synchronized
loop length derives from the shared transport grid, clamped to the physical 1 s minimum.
Smoke: `tools/tapeworm-midi-smoke.mjs`.

### Tail Gator — COMPLETE
Terminal Carrier routing module with an explicit automotive output terminal, normalizer,
tail lift and additive car/Bluetooth routing. Destination, level and mute are now real
module state with a level and expression gain stage and a hard mute. MIDI IN: CC7 level,
CC11 expression, CC16 mute, CC120/123 panic (mute + disarm + remove branch). Arming the
external output is deliberately front-panel only—no CC sequence can arm it—and restore
always comes back disarmed. The faceplate now mounts the shared editor. Smoke:
`tools/tail-gator-midi-smoke.mjs`.

### MIDIchlorian — COMPLETE
Physical MIDI output and event-recorder path. Patched MIDI IN is the only source (the old
global module-event broadcast is removed), it forwards ordinary channel messages through
the native bridge, and it refuses every System/Realtime status so F8/FA/FB/FC can never be
duplicated—Father Time stays the sole realtime bridge. Channel filter (omni or 1–16), thru
switch, a bounded 512-message recorder of real `{status,data1,data2,time}` and transport-
scheduled playback. MIDI IN: CC16 enabled, CC17 recording, CC18 clear, CC19 playback, CC20
thru; channel selection stays a panel control because no defined standard CC exists for it.
Smoke: `tools/midichlorian-midi-smoke.mjs`.

### Bluetooth Output — COMPLETE
Terminal audio-routing module for supported Bluetooth/system output destinations, additive
and non-car (car endpoints stay Tail Gator-gated). Device selection, level, expression and
mute are explicit module state; the chosen sink is now honoured by the routing authority
instead of always taking the first connected Bluetooth sink. MIDI IN: CC7 level, CC11
expression, CC16 mute, CC17 previous sink, CC18 next sink, CC120/123 panic (mute). The
surface uses canonical `screen`/`button`/`knob`/`switch` controls through the shared editor;
the bespoke text-only inline editor is gone. Smoke: `tools/bluetooth-output-midi-smoke.mjs`.

## Completion rule

The current MIDI rebuild pass is finished when the modules in the authoritative remaining list above have each been explicitly closed with relevant smoke coverage and a green full CI/build. Modules not in that list are not remaining MIDI-rebuild targets.

The authoritative remaining list is now empty: all twelve modules were rebuilt, each with
its own behavioral smoke registered in `.github/workflows/build-apk.yml`, plus the Phase 0
MIDI patch-domain smoke (`tools/midi-patch-domain-smoke.mjs`).

## Patch-domain note

MIDI is a third patch domain alongside Carrier and Clock (`docs/APP_ARCHITECTURE.md` §16).
Father Time exposes Clock jacks and the physical realtime bridge, not a patchable graph MIDI
jack: its earlier `midiInput`/`midiOutput` capability flags were removed because no graph
MIDI message ever flowed through them, and a visible jack that cannot be used is a defect.
Clock routing remains the way to patch timing; MIDI routing carries channel/performance
messages.
