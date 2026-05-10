# TicketFlow

TicketFlow är nu en liten fullstack-app för helpdeskärenden med:

- Backend i Node.js
- Lokal SQLite-databas via `node:sqlite`
- Inloggning med serverstyrda sessioner
- Rollerna `user` och `admin`
- Riktiga e-postutskick när en ticket markeras som löst
- Valbart light/dark mode

## Demo-konton

- User: `elev@skola.se` / `elev123`
- User: `leo@skola.se` / `elev123`
- User: `okruse45@gmail.com` / `oliver123`
- Admin: `admin@skola.se` / `admin123`

## Installera

Installera beroenden i projektmappen:

```powershell
npm install
```

## E-post

1. Kopiera `.env.example` till `.env`
2. Fyll i dina riktiga SMTP-uppgifter

### Gmail

```text
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=din-adress@gmail.com
SMTP_PASS=ditt-app-losenord
SMTP_FROM=TicketFlow <din-adress@gmail.com>
```

För Gmail behöver du normalt ett app-lösenord om tvåstegsverifiering är aktiverad.

### Outlook / Hotmail / Microsoft 365

```text
SMTP_HOST=smtp.office365.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=din-adress@outlook.com
SMTP_PASS=ditt-losenord-eller-app-losenord
SMTP_FROM=TicketFlow <din-adress@outlook.com>
```

Om SMTP inte är konfigurerat fungerar systemet ändå, men admin får då ett meddelande om att e-post inte kunde skickas.

## Starta

```powershell
npm start
```

Öppna sedan:

```text
http://localhost:3000
```

## Databas

Databasen skapas automatiskt i:

```text
data/ticketflow.db
```

## Funktioner

- Users kan logga in och skapa tickets
- Admins kan skapa nya users och admins direkt i adminpanelen
- Admins kan se systemöversikt och hantera alla tickets
- När en admin markerar en ticket som `Löst` skickas ett mejl till användaren
- Demoärenden kan laddas in från adminpanelen
