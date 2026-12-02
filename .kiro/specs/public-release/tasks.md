# Release checks

- Build the Docker image from the clean tree and type-check the application.
- Launch local-only from the resulting image.
- Check an exact TXT and PDF passage at narrow and wide widths and verify that the local-only reader issues no POST.
- Save identical PDFs in two independent sessions. Confirm that both owners retrieve their original bytes before and after restart, and that the other session receives 404.
- Before enabling assisted review on a deployment, verify provider access, the reconciled budget and independent visitor sessions. Confirm that a real result opens its source citation.
