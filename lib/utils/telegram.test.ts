import { describe, expect, it } from "vitest";
import { idsAutorizados, lerUpdate } from "./telegram";

describe("idsAutorizados", () => {
  it("aceita vírgula, espaço e ponto e vírgula, e ignora o que não é número", () => {
    expect([...idsAutorizados("7366553763, 123;456  abc")]).toEqual(["7366553763", "123", "456"]);
    expect(idsAutorizados(undefined).size).toBe(0);
    expect(idsAutorizados("").size).toBe(0);
  });
});

describe("lerUpdate", () => {
  const de = { id: 7366553763, username: "marcos", first_name: "Marcos" };

  it("texto numa conversa privada", () => {
    const u = lerUpdate({ update_id: 10, message: { message_id: 1, from: de, chat: { id: 7366553763, type: "private" }, text: "olá" } });
    expect(u).toMatchObject({ updateId: 10, fromId: "7366553763", chatId: "7366553763", chatPrivado: true, tipo: "texto", texto: "olá", callbackId: null });
  });

  it("áudio, foto e documento (com legenda)", () => {
    const chat = { id: 1, type: "private" };
    expect(lerUpdate({ update_id: 1, message: { message_id: 1, from: de, chat, voice: {} } })?.tipo).toBe("audio");
    expect(lerUpdate({ update_id: 2, message: { message_id: 2, from: de, chat, photo: [{}], caption: "posto" } })).toMatchObject({ tipo: "foto", texto: "posto" });
    expect(lerUpdate({ update_id: 3, message: { message_id: 3, from: de, chat, document: { mime_type: "application/pdf" } } })?.tipo).toBe("documento");
  });

  it("álbum: cada foto traz o id do grupo; foto mandada como arquivo é foto (21/10)", () => {
    const chat = { id: 1, type: "private" };
    const foto = lerUpdate({ update_id: 5, message: { message_id: 5, from: de, chat, photo: [{ file_id: "p" }], media_group_id: "123", caption: "post da entrega" } });
    expect(foto).toMatchObject({ tipo: "foto", grupoMidia: "123", texto: "post da entrega" });
    expect(lerUpdate({ update_id: 6, message: { message_id: 6, from: de, chat, photo: [{ file_id: "q" }], media_group_id: "123" } })).toMatchObject({ grupoMidia: "123", texto: null });
    const comoArquivo = lerUpdate({ update_id: 7, message: { message_id: 7, from: de, chat, document: { file_id: "d", mime_type: "image/jpeg", file_name: "obra.jpg" } } });
    expect(comoArquivo).toMatchObject({ tipo: "foto", arquivo: { fileId: "d", mime: "image/jpeg" } });
    expect(lerUpdate({ update_id: 8, message: { message_id: 8, from: de, chat, text: "oi" } })?.grupoMidia).toBeNull();
  });

  it("vídeo (05/12): como vídeo, como arquivo e a bolinha; em álbum traz o id do grupo", () => {
    const chat = { id: 1, type: "private" };
    const video = lerUpdate({ update_id: 9, message: { message_id: 9, from: de, chat, video: { file_id: "v", file_size: 9_000_000 }, caption: "faz o post", media_group_id: "77" } });
    expect(video).toMatchObject({ tipo: "video", texto: "faz o post", grupoMidia: "77", arquivo: { fileId: "v", mime: "video/mp4", tamanho: 9_000_000 } });
    const comoArquivo = lerUpdate({ update_id: 10, message: { message_id: 10, from: de, chat, document: { file_id: "d", mime_type: "video/quicktime", file_name: "IMG_1.MOV" } } });
    expect(comoArquivo).toMatchObject({ tipo: "video", arquivo: { fileId: "d", mime: "video/quicktime", nome: "IMG_1.MOV" } });
    expect(lerUpdate({ update_id: 11, message: { message_id: 11, from: de, chat, video_note: { file_id: "b" } } })).toMatchObject({ tipo: "video", arquivo: { fileId: "b" } });
  });

  it("mensagem de grupo não é conversa privada", () => {
    const u = lerUpdate({ update_id: 4, message: { message_id: 4, from: de, chat: { id: -100, type: "group" }, text: "oi" } });
    expect(u?.chatPrivado).toBe(false);
  });

  it("toque em botão", () => {
    const u = lerUpdate({ update_id: 5, callback_query: { id: "cb1", from: de, message: { chat: { id: 7366553763, type: "private" } }, data: "ok:abc" } });
    expect(u).toMatchObject({ tipo: "botao", texto: "ok:abc", callbackId: "cb1", fromId: "7366553763" });
  });

  it("arquivo: voz, maior foto, documento; e o texto do botão tocado", () => {
    const chat = { id: 1, type: "private" };
    expect(lerUpdate({ update_id: 8, message: { message_id: 8, from: de, chat, voice: { file_id: "v1", file_size: 9 } } })?.arquivo).toEqual({ fileId: "v1", mime: "audio/ogg", nome: null, tamanho: 9 });
    const foto = lerUpdate({ update_id: 9, message: { message_id: 9, from: de, chat, photo: [{ file_id: "p-pequena" }, { file_id: "p-grande" }] } });
    expect(foto?.arquivo).toMatchObject({ fileId: "p-grande", mime: "image/jpeg" });
    const pdf = lerUpdate({ update_id: 10, message: { message_id: 10, from: de, chat, document: { file_id: "d1", mime_type: "application/pdf", file_name: "nota.pdf" } } });
    expect(pdf?.arquivo).toMatchObject({ fileId: "d1", mime: "application/pdf", nome: "nota.pdf" });
    const toque = lerUpdate({
      update_id: 11,
      callback_query: {
        id: "cb2",
        from: de,
        data: "d:ok:abc",
        message: { message_id: 77, chat: { id: 7366553763, type: "private" }, reply_markup: { inline_keyboard: [[{ text: "✅ Confirmar", callback_data: "d:ok:abc" }, { text: "❌ Descartar", callback_data: "d:x:abc" }]] } },
      },
    });
    expect(toque).toMatchObject({ mensagemId: 77, botaoTexto: "✅ Confirmar", arquivo: null });
  });

  it("update sem remetente ou inválido", () => {
    expect(lerUpdate(null)).toBeNull();
    expect(lerUpdate({ update_id: 6 })).toBeNull();
    expect(lerUpdate({ update_id: 7, message: { message_id: 7, chat: { id: 1, type: "channel" } } })).toBeNull();
  });
});
