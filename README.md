# Cloud Kitchen WhatsApp Automation Bot

An automated WhatsApp ordering and customer-reply bot built with Node.js and `whatsapp-web.js`, integrated with an owner dashboard and Google Sheets order tracking.

## Key Features
- Automated customer replies and menu handling via WhatsApp
- Real-time order parsing (items, delivery location, time slot, payment status)
- Interactive owner dashboard (`dashboard.html`) for monitoring orders
- Automated Google Sheets webhook integration for order logging

## Tech Stack
- **Runtime:** Node.js
- **Messaging:** `whatsapp-web.js`
- **Frontend Dashboard:** HTML, CSS, JavaScript

## Setup
1. Clone the repository
2. Run `npm install`
3. Configure environment variables / webhook URL
4. Run `node index.js` and scan the QR code to link WhatsApp