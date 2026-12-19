<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Responsive UI standard

Every new page, user-facing feature, or substantial UI change must work from small phones through desktop. Use responsive CSS and available space for layout decisions. Preserve Crime Recordings’ dark-and-gold visual identity and existing authorization and media-access restrictions.

| Layout | Representative viewport in CSS pixels |
| --- | --- |
| Small mobile | 320–375 px wide |
| iPhone Duo, folded | 382 × 580 |
| Standard iPhone | 390–430 px wide |
| iPhone Duo, unfolded | 669 × 867 |
| Tablet | 768–1024 px wide |
| Desktop | 1440 px wide |

- Use Chrome responsive mode or existing Playwright infrastructure. Cover each viewport category on the affected pages. For major responsive changes, also check intermediate widths and switch orientations without reloading. An iPhone simulator is optional and extra testing frameworks are needed only when existing tools cannot cover the change.
- Check navigation, readable text, accessible touch targets, keyboard and focus behavior, horizontal overflow, clipped or overlapping controls, and image proportions.
- Where relevant, verify that audio and video fit their containers and keep playing across viewport changes. Confirm expandable documents stay open, photograph viewers keep their selection, and graphic-content acknowledgment and authorization still gate access. Use local fixtures or approved test sessions for protected flows.
- Keep checks proportional to the change. Reuse existing previews and browser tools. Changes outside presentation can skip the responsive matrix.
- Include a short responsive verification summary in every UI release report with tested viewport sizes, pages or components, any layout issues, pass or fail status, and any browser-specific behavior left untested.

Run the lightweight geometry smoke check documented in [README.md](README.md) when useful. Verify interactions separately wherever the change affects them.

## Permanent Libby Nixon memorial

- The Unsolved Cases section is permanently dedicated to Libby Bertha Terrell Nixon. Keep her full name and the approved memorial wording prominently on `/unsolved`, separate from the case listings.
- When adding cases or redesigning the page, keep the memorial’s placement and prominence. Only an explicit request from the site owners authorizes changing the dedication.
- Preserve Libby’s individual case page and genuine photograph.

## Development and production releases

- Begin from the current GitHub main branch and create a
  dedicated feature branch for each approved change.
- Preserve existing production functionality, authorization,
  subscriber access, financial operations and protected media.
- Use approved synthetic local configuration. Keep production
  credentials and customer data out of ordinary development.
- Run applicable regression tests, TypeScript, lint, production
  builds and responsive browser checks before publication.
- Review the complete feature diff and exclude credentials,
  local configuration, generated files and unrelated changes.
- Publish feature branches through GitHub pull requests.
  Obtain explicit owner approval before merging into main.
- Ordinary non-production Vercel builds are intentionally
  skipped. Validate feature changes locally.
- Allow the existing GitHub integration to deploy production
  automatically from main. Manual source uploads require
  separate explicit owner approval.
- Verify deployment provenance, production availability,
  affected functionality and known-good rollback availability.
- Database migrations and production data changes require
  separate explicit authorization.
