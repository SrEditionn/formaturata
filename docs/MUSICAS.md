# Página /musicas — instruções rápidas

**Alunos:** `seusite/musicas` → tocam no próprio nome e escolhem: **Buscar** no YouTube, colar **Link** do YouTube, enviar **Arquivo** de áudio ou **Qualquer** música. Trecho de no máximo **40 s**.
**Organização:** `seusite/musicas/admin` (pede a chave) → ouvir, baixar MP3 (nome do aluno e minutagem), ZIP com os trechos disponíveis, planilha CSV e "Liberar edição".

## Variáveis no Netlify (Site configuration → Environment variables) e novo deploy
| Nome | Para quê |
|---|---|
| `MUSICAS_ADMIN_KEY` | senha da tela da organização (invente uma longa) |
| `MUSICAS_TUNELIO_API_KEY` | chave opcional do provedor de áudio. Configure-a para as funções se a origem bloquear a obtenção direta |
| `MUSICAS_YT_API_KEY` | chave da API do YouTube — só para a **busca** (o link funciona sem ela) |

**Chave do YouTube (grátis):** console.cloud.google.com → criar projeto → "APIs e serviços" → ativar **YouTube Data API v3** → Credenciais → Criar chave de API (restrinja à YouTube Data API v3). A cota gratuita dá ~100 buscas por dia; buscas repetidas ficam em cache.

## Como funciona
- **YouTube:** o site preserva o vídeo escolhido e prepara o MP3 com início e fim salvos, fade de entrada de até 250 ms e de saída de até 450 ms. O painel toca o MP3 pronto ou usa o player do YouTube enquanto o arquivo estiver pendente. **Preparar MP3 pendentes** repete a tentativa e o painel mostra o progresso.
- **Arquivo:** o corte e a conversão para **MP3 320 kbps** acontecem no celular do aluno; o servidor confere a duração real (máx. 40 s) e guarda no armazenamento privado.
- Cada aluno só altera a própria escolha (aparelho/link privado). Se alguém perder o acesso: **Liberar edição** na tela da organização.
- Lista de alunos: `netlify/functions/_musicas/alunos.mjs` (editar e fazer novo deploy).

Se o servidor não conseguir obter a origem, use a chave do provedor ou rode `node scripts/preparar-musicas-local.mjs` no computador com Node, FFmpeg, yt-dlp e `MUSICAS_ADMIN_KEY` no ambiente. Também é possível anexar um MP3 já cortado na linha do aluno.
