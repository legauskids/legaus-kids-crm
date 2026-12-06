import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Default é 1MB — estoura fácil com PDF escaneado (cartão CNPJ, orçamento)
    // ou foto de produto tirada de celular, que chegam ao servidor como
    // Server Action (base64/multipart) antes de qualquer redimensionamento.
    serverActions: {
      bodySizeLimit: "10mb",
    },
  },
  // ffmpeg das músicas dos stories (2026-10-29) e dos vídeos dos posts
  // (2026-12-05): fica fora do bundle e o binário (~80 MB) vai só no pacote
  // das rotas que mexem com áudio/vídeo.
  serverExternalPackages: ["ffmpeg-static"],
  // As artes dos posts são desenhadas no servidor com as fontes e a logo lidas
  // do disco (lib/server/postagem-render.ts): vão junto no pacote da função.
  outputFileTracingIncludes: {
    "/api/imagem/postagem-arte/[id]": ["./public/fontes-marca/*.ttf", "./public/legaus-logo.png"],
    "/api/imagem/arte-video/[id]": ["./node_modules/ffmpeg-static/ffmpeg", "./public/fontes-marca/*.ttf", "./public/legaus-logo.png"],
    "/api/marketing/musicas": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/marketing/videos": ["./node_modules/ffmpeg-static/ffmpeg"],
    // Apresentação do orçamento (2026-11-06): páginas do modelo, rodapé, logo e fontes.
    "/api/pdf/orcamento/[id]/apresentacao": ["./public/apresentacao/*.jpg", "./public/fontes-marca/Baloo2-ExtraBold.ttf", "./public/fontes-marca/Nunito-*.ttf"],
  },
};

export default nextConfig;
