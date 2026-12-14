# Página /fotos — instruções rápidas

**O que é:** `seusite/fotos` (galeria + pagamento Mercado Pago Checkout Pro) e `seusite/fotos/pedido` (retorno e downloads).
Prévias (500 px, marca d'água) ficam no site; **os originais ficam no Netlify Blobs (privado)** e só saem por `/api/fotos/download` depois do pagamento confirmado no servidor.

## 1. Mercado Pago (credenciais e webhook)
1. mercadopago.com.br/developers → **Suas integrações** → criar aplicação → produto **Checkout Pro**.
2. **Credenciais de teste**: copie o *Access Token* de teste (para testar primeiro). Depois, as de **produção**.
3. **Webhooks → Configurar notificações**: URL `https://SEU-SITE/api/fotos/webhook`, evento **Pagamentos**. Salve e clique em **Revelar** a *assinatura secreta*.
4. Pix: a conta precisa ter chave Pix cadastrada. O checkout já oferece Pix, cartão e saldo (boleto fica desligado).

## 2. Variáveis no Netlify (Site configuration → Environment variables)
| Nome | Valor |
|---|---|
| `MP_FOTOS_ACCESS_TOKEN` | Access Token (teste ou produção) |
| `MP_FOTOS_WEBHOOK_SECRET` | assinatura secreta do webhook |
| `FOTOS_SITE_URL` *(opcional)* | `https://seu-dominio` se o site tiver mais de um endereço |

Depois de salvar, faça um novo deploy. **Nunca** coloque esses valores no código/GitHub.

## 3. Enviar as fotos (no seu computador)
1. Junte todos os JPGs numa pasta **fora do repositório** (ex.: `Documentos\FotosFormatura`).
2. Pegue o **Site ID** (Netlify → Site configuration → Site ID) e crie um **token pessoal** (Netlify → User settings → Applications → Personal access tokens).
3. No terminal (precisa do Node 20+):
```
cd scripts
npm install
# Windows PowerShell:
$env:NETLIFY_SITE_ID="..."; $env:NETLIFY_AUTH_TOKEN="..."
node preparar-fotos.mjs "C:\Users\voce\Documents\FotosFormatura"
# Mac/Linux: NETLIFY_SITE_ID=... NETLIFY_AUTH_TOKEN=... node preparar-fotos.mjs ~/FotosFormatura
```
O script gera `fotos/previas/*.jpg` + `fotos/catalogo.json` e envia os originais ao armazenamento privado.
`--otimizar` reduz o original enviado (lado maior 3600 px, qualidade 92) e diminui bastante o espaço usado; `--marca "TEXTO"` muda o texto da marca d'água; `--so-previas` não envia originais.
4. Faça commit e push de `fotos/` (só prévias, ~50 KB cada). Rodar de novo é seguro: fotos iguais não são reenviadas.

## 4. Teste no ambiente de teste do Mercado Pago (antes de abrir para a turma)
Use o token de **teste** e o deploy da branch. Pague com um comprador de teste (Mercado Pago → Suas integrações → Contas de teste).
- [ ] Escolher 2 fotos mostra R$ 10,00 e o checkout abre com **R$ 10,00**.
- [ ] Pagamento pendente → "Aguardando confirmação" e nenhum download funciona.
- [ ] Pagamento aprovado → "Pagamento aprovado"; só as 2 fotos escolhidas baixam (individual e ZIP).
- [ ] Webhook: Mercado Pago → Webhooks → *Simular notificação* responde 200 (assinatura válida).
- [ ] Abrir o link do pedido em outro navegador sem o link privado → "Pedido não encontrado".
Depois troque as variáveis pelas de **produção** e refaça 1 compra real de R$ 5,00 (pode estornar).

## Limites e cuidados
- Prévia com marca d'água dificulta reaproveitamento, mas print de tela e remoção por IA continuam possíveis.
- O pedido só abre no aparelho da compra ou pelo **link privado** (mostrado na tela de pedido). Não há e-mail automático no site hoje.
- Foto original acima de ~18 MB pode falhar no download: o script avisa.
- Reembolso no Mercado Pago bloqueia os downloads do pedido automaticamente.
- Testes automáticos: `npm install && npm test`. Simulador local: `node tests/dev-server.mjs` → `http://localhost:8888/fotos`.

## Painel de fotos e cupons

No Netlify, crie a variável **FOTOS_ADMIN_TOKEN** no ambiente de produção, disponível para Functions.
Use uma senha aleatória de 6 a 256 caracteres. Evite sequências e senhas que você já usa. O painel limita o total de tentativas de login. Faça um deploy para disponibilizar a variável.
Abra **/fotos/admin** e use essa senha para entrar.

- **Cupons**: clique em um código para editá-lo ou em **Novo cupom**. Escolha percentual ou valor fixo e deixe **Cupom ativo** marcado para que o comprador possa usar. O exemplo **TURMA20** começa inativo. O desconto não pode zerar o valor do pedido.
- **Um checkout**: o código individual é reservado quando o link de pagamento é gerado. Em caso de abandono, o comprador pode retomar pelo próprio pedido ou você pode criar outro código. Cupons normais continuam reutilizáveis enquanto ativos.
- **Dar fotos de presente**: escolha as fotos e clique em **Gerar link de presente**. Envie o link (ou o código de 100%) no privado. Ele libera apenas essas fotos, uma vez e sem passar pelo Mercado Pago. O mesmo navegador pode retomar o resgate ou compartilhar seu link privado do pedido.
- **Adicionar fotos**: selecione os JPGs originais. O painel aceita até 18 MB por arquivo e publica cada foto assim que tanto a prévia com marca d'água quanto o original privado estiverem gravados. O painel detecta arquivos idênticos e acrescenta as fotos às existentes. Não precisa de commit ou deploy para cada envio.
- **Gerenciar catálogo**: abra **Ver fotos publicadas**. Use **Retirar** para remover a foto da galeria ou **Substituir** para enviar outro JPG para o mesmo lugar no catálogo. A troca só entra depois que o novo original e a nova prévia foram gravados. Compras anteriores continuam acessando seus originais.
