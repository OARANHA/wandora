# ADR 0455 — Curadoria do catálogo Paperclip por nicho (status ao vivo, risco, controle do Escritório e decisões do Aranha)

- Status: **IMPLEMENTADO EM CÓDIGO / TESTES LOCAIS VERDES / PR ABERTO SEM MERGE**
- Data: 2026-12-29
- Base: `main` `e1f3d684c9c75139fb62b9d93458127f6ae4a008` (merge do #469)
- Estende: ADR 0432 (curadoria de plugins e cards no Escritório), ADR 0441 (pacotes de nicho v1)
- Evidência da leitura ao vivo: `docs/decisions/evidence/0455-catalog-live-verification.json`

## Contexto

A curadoria do #434/#446 já tinha allow-list default-deny e três pacotes por segmento, mas não registrava item a item: se o item existe no catálogo Paperclip **ao vivo**, qual é o risco de leitura/escrita, o que o Escritório consegue ligar/desligar por empresa e o que ainda depende de decisão do Aranha. Este corte fecha essa lacuna sem ativar nada, sem criar pacote paralelo e sem alterar o catálogo do Paperclip.

## 1. Catálogo e documentação ao vivo (29/12/2026)

- Instância: container `wandora-paperclip`, imagem `wandora/paperclip:v2026.1221.0-rebase-candidate`.
- `GET /api/health` → `version`/`serverVersion` `v2026.1221.0`, commit `f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7`, modo `authenticated`, exposição `private`.
- `GET /api/companies/32784eba-1410-4c8e-b271-ab0f828797a1/tools/gallery` → **102 apps** no array `apps` = **101 apps embutidos + 1 plugin ELUS360**; `pluginApps` com 1 entrada; `apps` inclui o plugin. Leitura feita de dentro da rede privada com a credencial de operador em custódia do Paperclip; o token não foi copiado, impresso nem versionado. A documentação do próprio catálogo foi lida em `guidanceMd`, `warnings`, `capabilityProfile` e `reviewedTools`.
- Observações relevantes da documentação ao vivo:
  - ELUS360 (`bridge`, plugin): `reviewedTools` com 8 leituras, 4 escritas e 0 destrutivas; escritas só depois de aprovação do dono no Paperclip.
  - Google Agenda, Sheets e Gmail: MCPs do Google Workspace em **Developer Preview**; exigem habilitar APIs no projeto Google Cloud e registrar o callback do Paperclip. Gmail não habilita envio; rascunho e arquivamento exigem aprovação.
  - Shopify: `storefront-mcp` é a vitrine pública, não é Admin API; loja precisa ser pública e ter domínio `myshopify.com`. `ucp-commerce` usa o perfil hospedado de exemplo enquanto o perfil de produção do Paperclip é estabelecido.
  - Não existe app com slug `whatsapp` nem app `shopify-admin` (Admin API) no catálogo ao vivo.

## 2. Relação curada por nicho (dado versionado em `apps/platform-admin/src/packages.mjs`)

Cada item de `PACKAGES` agora declara `liveCatalog`, `risk`, `riskLabel`, `officeControl` e `aranhaDecisions`; cada pacote declara `pendingCatalog`. A validação roda na importação e falha fechado se um app não estiver marcado como encontrado, se faltar risco/controle/decisão, ou se um pendente for oferecido como disponível.

| Nicho | Item | Existe no catálogo ao vivo? | Risco | O que o Escritório liga/desliga por empresa | Depende de decisão do Aranha |
|---|---|---|---|---|---|
| Elétrica/Serviços | ELUS360 (plugin) | Sim (`bridge`, S3) | Leitura (8) + escrita de CRM (4) em Ask first; 0 destrutivas | `company.plugin` com pacote aplicado, conexão ELUS360 da empresa e 4 escritas em Ask first | Custo: cobrança real/plano fora do modo teste |
| Elétrica/Serviços | Google Agenda | Sim (`customer-read-oauth` S3; `customer-write-oauth` S4) | Leitura; escrita opcional em Ask first | `connector.enabled` com pacote aplicado, conector da empresa, método curado, catálogo válido e guardas Ask first/block | OAuth de terceiro (Google Cloud/callback) e verificação de provedor (Developer Preview) |
| Elétrica/Serviços | Google Sheets | Sim (`customer-read-oauth` S3; `customer-write-oauth` S4; `local` S3 excluído) | Leitura; escrita opcional em Ask first; método local fora | `connector.enabled` nas mesmas guardas | OAuth de terceiro e verificação de provedor |
| Elétrica/Serviços | Gmail | Sim (`customer-read-oauth` S3; `customer-draft-oauth` S4; `customer-archive-oauth` S4 excluído) | Leitura; rascunho opcional em Ask first; sem envio nem arquivamento | `connector.enabled` nas mesmas guardas | OAuth de terceiro e verificação de provedor |
| Elétrica/Serviços | WhatsApp (canal) | **Não — PENDENTE/não encontrado** | Indisponível | Nada a ligar/desligar | Verificação de provedor (se um dia existir conector revisado) |
| Loja/Comércio | ELUS360 (plugin) | Sim (`bridge`, S3) | Leitura (8) + escrita de CRM (4) em Ask first | `company.plugin` com pacote aplicado, conexão ELUS360 da empresa e 4 escritas em Ask first | Custo: cobrança real/plano fora do modo teste |
| Loja/Comércio | Shopify Storefront (`storefront-mcp`) | Sim (S3, auth none, loja pública) | Leitura da vitrine; carrinho do comprador em Ask first quando classificado como escrita; sem Admin API/UCP checkout | `connector.enabled` nas mesmas guardas; `ucp-commerce` fica fora | Verificação de provedor (loja pública/domínio `myshopify.com` e perfil production do UCP fora) |
| Loja/Comércio | Google Sheets | Sim (mesmos métodos/riscos) | Leitura; escrita opcional em Ask first; método local fora | `connector.enabled` nas mesmas guardas | OAuth de terceiro e verificação de provedor |
| Loja/Comércio | Gmail | Sim (mesmos métodos/riscos) | Leitura; rascunho opcional em Ask first; sem envio nem arquivamento | `connector.enabled` nas mesmas guardas | OAuth de terceiro e verificação de provedor |
| Loja/Comércio | WhatsApp (canal) | **Não — PENDENTE/não encontrado** | Indisponível | Nada a ligar/desligar | Verificação de provedor |
| Loja/Comércio | Shopify Admin (pedidos, produtos e clientes) | **Não — PENDENTE/não encontrado** | Indisponível | Nada a ligar/desligar | Verificação de provedor |
| Clínica | ELUS360 (plugin) | Sim (`bridge`, S3) | Leitura (8) + escrita de CRM (4) em Ask first; somente comercial, sem dados clínicos | `company.plugin` com pacote aplicado, conexão ELUS360 da empresa e 4 escritas em Ask first | Custo: cobrança real/plano fora do modo teste |
| Clínica | Google Agenda | Sim (`customer-read-oauth` S3; `customer-write-oauth` S4) | Leitura; escrita opcional em Ask first | `connector.enabled` nas mesmas guardas | OAuth de terceiro e verificação de provedor |
| Clínica | WhatsApp (canal) | **Não — PENDENTE/não encontrado** | Indisponível | Nada a ligar/desligar | Verificação de provedor |

Itens fora do pacote por risco continuam explícitos em `excluded` (financeiro, infraestrutura, agregadores, comunicação, engenharia, IA, conteúdo, método e dados clínicos). `whatsapp` saiu de `excluded` e passou para `pendingCatalog`, porque o motivo correto é **não existir no catálogo ao vivo**, não risco de um conector existente.

## 3. Estrutura estendida do #446

- `niche-packages.mjs` continua sendo a camada de nicho sobre `packages.mjs`, sem cópia paralela. `NICHE_CATALOG_REFERENCE` passa à revisão `2026-12-29.1` e registra o método de leitura.
- `evaluateNicheCapacity` devolve, por ferramenta, `liveCatalog`, `risk`, `riskLabel`, `officeControl` e `aranhaDecisions`, e devolve `pendingCatalog` do segmento com `available: false`. Nada disso ativa pacote de nicho: a capacidade efetiva segue `false` e fail-closed (ADR 0441 §6).
- O Escritório mostra em cada card e na ficha da empresa: status no catálogo ao vivo, risco, o que o Escritório pode ligar/desligar por empresa e o que depende do Aranha. Itens pendentes aparecem em bloco próprio com selo **PENDENTE · não encontrado** e nunca no grid de itens disponíveis.

## 4. Testes e negativos

- `npm run verify` em `apps/platform-admin` (Node 22.23.2): **95/95 verdes**.
- Cobertura nova: referência ao vivo de 29/12 (`v2026.1221.0`, commit `f5ed6c4`, 102 entradas), método de leitura sem token, todos os apps com `liveCatalog: found`, risco leitura/escrita Ask first, ação de controle do Escritório conforme o tipo (`company.plugin`/`connector.enabled`), decisões do Aranha válidas por item, pendentes `whatsapp` (3 nichos) e `shopify-admin` (loja) como `not-found`, pendente nunca no grid de disponíveis, `pendingCatalog` exposto com `available: false`, e resposta do Escritório com os rótulos de decisão.
- Guarda de importação: pacote sem `pendingCatalog`, app sem status ao vivo/risco/controle/decisão, ação de controle incorreta ou pendente oferecido como app falham no carregamento do módulo.

## 5. Limites e não-objetivos

- Sem merge, sem deploy, sem ativar conector, plugin ou pacote de nicho.
- Nada foi alterado no Paperclip, no schema, na migração 021, na policy ELUS360, no Stripe, na VPS ou no Portainer.
- Nenhum preço, custo, provedor novo, OAuth ou verificação de provedor foi contratado ou configurado; custo é rodapé de decisão, não valor.
- Dados clínicos e prontuários continuam fora do CRM e dos agentes; a clínica só recebe ELUS360 comercial e agenda com aprovação.
