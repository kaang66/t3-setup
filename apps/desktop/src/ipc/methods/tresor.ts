import {
  TresorFreigabeInput,
  TresorLernenErgebnis,
  TresorLernenInput,
  TresorSeite,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as Tresor from "../../preview/Tresor.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const tresorListe = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.TRESOR_LISTE_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(TresorSeite),
  handler: Effect.fn("desktop.ipc.tresor.liste")(function* () {
    return yield* (yield* Tresor.Tresor).liste;
  }),
});

export const tresorLernen = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.TRESOR_LERNEN_CHANNEL,
  payload: TresorLernenInput,
  result: TresorLernenErgebnis,
  handler: Effect.fn("desktop.ipc.tresor.lernen")(function* ({ environmentId, adresse }) {
    return yield* (yield* Tresor.Tresor).lernen(environmentId, adresse);
  }),
});

export const tresorFreigeben = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.TRESOR_FREIGEBEN_CHANNEL,
  payload: TresorFreigabeInput,
  result: Schema.Array(TresorSeite),
  handler: Effect.fn("desktop.ipc.tresor.freigeben")(function* ({ id, frei }) {
    return yield* (yield* Tresor.Tresor).freigeben(id, frei);
  }),
});

export const tresorLoeschen = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.TRESOR_LOESCHEN_CHANNEL,
  payload: Schema.String,
  result: Schema.Array(TresorSeite),
  handler: Effect.fn("desktop.ipc.tresor.loeschen")(function* (id) {
    return yield* (yield* Tresor.Tresor).loeschen(id);
  }),
});
