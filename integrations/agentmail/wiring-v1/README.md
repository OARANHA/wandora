# AgentMail wiring v1 (atrás do adapter desligado)

Manifesto declarativo em `apps/core/config/agentmail-wiring-v1.json` (validado por teste do Core). Contém apenas **nomes** de variáveis, referência `secret_ref` e identidades de teste; nenhum valor de segredo.

- Custódia lida pelo Core: arquivo no host `/opt/wandora/stacks/core/secrets/agentmail-api-key`, montado somente leitura em `/run/secrets/wandora/agentmail.api-key`.
- Variável que aponta o caminho (sem valor): `WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE`.
- Nome de referência no cofre do Paperclip (sem valor): `wandora.employee-mailbox.agentmail-api-key` (`secret_ref`).
- Identidade da Ana: `ana-wandora@agentmail.to`.
- Destinatário de teste do onboarding: `teste-onboarding@agentmail.to` (convite ainda não enviado).

O passo de colagem restante do Aranha é no arquivo do host acima, com modo `0600`; o overlay `infra/stacks/core/compose.employee-mailbox-agentmail.yaml` monta o arquivo e mantém o envio desligado por padrão.
