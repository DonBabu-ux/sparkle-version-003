# E2E Walkthrough Report

Routes: 262 (phone + laptop). Pages with findings: 91.

Coverage: 131 planned routes; unresolved (no data): /moments/:id, /story/:storyId, /post/:id, /marketplace/orders/:orderId, /marketplace/messages/:conversationId, /support/ticket/:ticketId; admin-only (not walked): /admin, /admin/storage.

## phone /login
- ended at /dashboard
- rendered: 854 chars, 5 images, 21 buttons, 2 inputs
- network: `503 /api/security/alerts/unacknowledged`
- network: `503 /api/calls/history`
- interaction: click "Close" → navigated to /dashboard
- interaction: click "Not now" → navigated to /dashboard
- interaction: click "Manage all permissions" → navigated to /dashboard
- interaction: click "Verify your email

Confirms it is you, a" → navigated to /dashboard
- interaction: click "Add a profile photo

So classmates and s" → navigated to /dashboard
- interaction: click "Write a short bio

One line about you he" → navigated to /dashboard
- interaction: click "I'll do this later" → navigated to /dashboard
- interaction: click "Search..." → navigated to /dashboard

## phone /signup
- ended at /dashboard
- rendered: 559 chars, 5 images, 16 buttons, 2 inputs
- interaction: click "Close" → navigated to /dashboard
- interaction: click "Not now" → navigated to /dashboard
- interaction: click "Open settings" → navigated to /dashboard
- interaction: click "Manage all permissions" → navigated to /dashboard
- interaction: click "Search..." → navigated to /dashboard
- interaction: click "2" → navigated to /dashboard
- interaction: click "Create" → navigated to /dashboard
- interaction: click "What's on your mind, QA Tester?" → navigated to /dashboard

## phone /recovery
- rendered: 280 chars, 0 images, 6 buttons, 1 inputs
- interaction: click "Return to Sparkle Sign In →" → navigated to /dashboard

## phone /onboarding/about
- rendered: 2957 chars, 0 images, 9 buttons, 0 inputs
- interaction: click "Get started ✦" → navigated to /dashboard
- interaction: click "Start Campus Setup
→" → navigated to /dashboard
- interaction: click "Campus" → navigated to /dashboard
- interaction: click "Get Started with Sparkle ✦" → navigated to /dashboard

## phone /onboarding/sheets
- rendered: 3006 chars, 0 images, 9 buttons, 0 inputs
- interaction: click "Get started ✦" → navigated to /dashboard
- interaction: click "Campus" → navigated to /dashboard
- interaction: click "Get Started with Sparkle ✦" → navigated to /dashboard

## phone /onboarding/sheet
- rendered: 3006 chars, 0 images, 9 buttons, 0 inputs
- interaction: click "Get started ✦" → navigated to /dashboard
- interaction: click "Start Campus Setup
→" → navigated to /dashboard
- interaction: click "Campus" → navigated to /dashboard
- interaction: click "Get Started with Sparkle ✦" → navigated to /dashboard

## phone /onboarding-sheet
- rendered: 2970 chars, 0 images, 9 buttons, 0 inputs
- interaction: click "Get started ✦" → navigated to /dashboard
- interaction: click "Start Campus Setup
→" → navigated to /dashboard
- interaction: click "Campus" → navigated to /dashboard
- interaction: click "Get Started with Sparkle ✦" → navigated to /dashboard

## phone /legal
- rendered: 1545 chars, 0 images, 2 buttons, 1 inputs
- interaction: click "Back" → navigated to /about

## phone /invite
- rendered: 550 chars, 4 images, 12 buttons, 0 inputs
- **horizontal overflow**

## phone /moments
- rendered: 1281 chars, 25 images, 103 buttons, 1 inputs
- network: `net::ERR_FAILED https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media/reel/2026/11/97f4f2ac-6300-41ef-a9b8-da4feb6c9519.mp`
- network: `net::ERR_FAILED https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media/reel/2026/11/986d7aec-c9a0-4b2c-bc34-f75db9197130.mp`
- network: `net::ERR_FAILED https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media/reel/2026/11/9da5b5e1-6e54-4d21-be05-6ff8a8f1c95f.mp`
- network: `net::ERR_FAILED https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media/reel/2026/11/c2ac9e31-d33e-4724-a8f0-bd40ab3e4dcb.mp`
- network: `503 /api/calls/history`
- network: `503 /api/notifications`
- interaction: click "Create" → +0 console, +0 exceptions, +1 failed
- interaction: click "Go back" → +0 console, +0 exceptions, +5 failed
- interaction: click "0" → +0 console, +0 exceptions, +1 failed
- interaction: click "0" → navigated to /moments/708723c8-5ea4-4293-bc9e-f022098a0024
- interaction: click "Search" → +0 console, +0 exceptions, +2 failed

## phone /moments/studio
- rendered: 222 chars, 0 images, 2 buttons, 0 inputs
- interaction: click "Go Live" → navigated to /streams

## phone /moments/drafts
- rendered: 246 chars, 0 images, 2 buttons, 0 inputs
- interaction: click "Create a reel" → navigated to /moments/create

## phone /moments/create
- rendered: 580 chars, 10 images, 39 buttons, 0 inputs
- interaction: click "Close" → navigated to /dashboard

## phone /messages/settings
- rendered: 2847 chars, 0 images, 62 buttons, 0 inputs
- interaction: click "Back to messages" → navigated to /messages

## phone /groups/create
- rendered: 499 chars, 2 images, 3 buttons, 2 inputs
- interaction: click "Back to Circles" → navigated to /groups

## phone /connect
- rendered: 1242 chars, 23 images, 49 buttons, 1 inputs
- network: `net::ERR_BLOCKED_BY_ORB https://lh3.googleusercontent.com/a/ACg8ocLZf8xOrlOo8CRjf2ZRXOoFtw8N__vyIms8Fz54zFndyPWyD2Y=s96-c`

## phone /marketplace/order
- ended at /marketplace
- rendered: 667 chars, 24 images, 13 buttons, 0 inputs
- interaction: click "Create" → navigated to /marketplace
- interaction: click "Categories" → navigated to /marketplace
- interaction: click "Search" → navigated to /marketplace
- interaction: click "Using estimated location
Kenya · 15 km" → navigated to /marketplace
- interaction: click "Previous Image" → navigated to /marketplace
- interaction: click "Next Image" → navigated to /marketplace
- interaction: click "Go to slide 1" → navigated to /marketplace
- interaction: click "Go to slide 2" → navigated to /marketplace

## phone /marketplace/my-shop
- rendered: 227 chars, 4 images, 9 buttons, 0 inputs
- **horizontal overflow**

## phone /ai
- rendered: 81 chars, 0 images, 3 buttons, 1 inputs
- interaction: click "Search Sparkle" → navigated to /ai/search
- interaction: click "Friend Discovery" → navigated to /ai/friend

## phone /ai/search
- rendered: 73 chars, 0 images, 1 buttons, 0 inputs
- interaction: click "Back" → navigated to /ai

## phone /ai/friend
- rendered: 80 chars, 0 images, 1 buttons, 0 inputs
- interaction: click "Back" → navigated to /ai

## phone /hub
- rendered: 696 chars, 3 images, 49 buttons, 0 inputs
- interaction: click "Post" → navigated to /marketplace/sparkly

## phone /lost-found
- rendered: 2383 chars, 25 images, 41 buttons, 1 inputs
- network: `404 /uploads/sparkle_uploads/media-1773072154861`
- network: `404 /uploads/sparkle_uploads/media-1773072152574`
- network: `404 /uploads/sparkle_uploads/media-1772015603121`
- network: `404 /uploads/sparkle_uploads/media-1770967455228`
- network: `404 /uploads/sparkle_uploads/media-1770812069206`
- network: `404 /uploads/sparkle_uploads/media-1770812066668`

## phone /admin/login
- rendered: 169 chars, 3 images, 6 buttons, 0 inputs
- network: `403 /api/admin/credentials/status`

## phone /stories/220c56a4-c1db-4b0c-9b53-5455efc35f95
- ended at /dashboard
- rendered: 368 chars, 5 images, 12 buttons, 2 inputs
- network: `404 /api/stories/single/220c56a4-c1db-4b0c-9b53-5455efc35f95`
- interaction: click "Search..." → navigated to /dashboard
- interaction: click "What's on your mind, QA Tester?" → +0 console, +0 exceptions, +1 failed
- interaction: click "What's on your mind, QA Tester?" → navigated to /dashboard
- interaction: click "Dismiss" → +0 console, +0 exceptions, +1 failed
- interaction: click "Dismiss" → navigated to /dashboard

## phone /groups/3bf38af7-4bce-4806-af52-16566d314a72
- rendered: 23 chars, 3 images, 3 buttons, 0 inputs
- network: `403 /api/groups/3bf38af7-4bce-4806-af52-16566d314a72/posts`

## phone /groups/3bf38af7-4bce-4806-af52-16566d314a72/settings
- ended at /groups/3bf38af7-4bce-4806-af52-16566d314a72
- rendered: 23 chars, 3 images, 3 buttons, 0 inputs
- network: `403 /api/groups/3bf38af7-4bce-4806-af52-16566d314a72/requests`
- network: `403 /api/groups/3bf38af7-4bce-4806-af52-16566d314a72/posts`
- interaction: click "Create" → navigated to /groups/3bf38af7-4bce-4806-af52-16566d314a72

## phone /marketplace/seller/cfa964ed-d0a2-488d-9c7c-e93931f3f348
- rendered: 182 chars, 5 images, 10 buttons, 0 inputs
- **horizontal overflow**

## phone /legal/terms
- rendered: 72424 chars, 0 images, 222 buttons, 0 inputs
- **horizontal overflow**
- interaction: click "Back" → navigated to /legal
- interaction: click "Privacy Policy
v1.0" → navigated to /legal/privacy
- interaction: click "Community Guidelines
v1.0" → navigated to /legal/community-guidelines
- interaction: click "Cookie Policy
v1.0" → navigated to /legal/cookies
- interaction: click "Copyright Policy
v1.0" → navigated to /legal/copyright
- interaction: click "Acceptable Use
v1.0" → navigated to /legal/acceptable-use

## phone /legal/privacy
- rendered: 23308 chars, 0 images, 70 buttons, 0 inputs
- **horizontal overflow**
- interaction: click "Back" → navigated to /legal
- interaction: click "Terms of Service
v1.0" → navigated to /legal/terms
- interaction: click "Community Guidelines
v1.0" → navigated to /legal/community-guidelines
- interaction: click "Cookie Policy
v1.0" → navigated to /legal/cookies
- interaction: click "Copyright Policy
v1.0" → navigated to /legal/copyright
- interaction: click "Acceptable Use
v1.0" → navigated to /legal/acceptable-use

## phone /legal/community-guidelines
- rendered: 54540 chars, 0 images, 65 buttons, 0 inputs
- **horizontal overflow**
- interaction: click "Back" → navigated to /legal
- interaction: click "Terms of Service
v1.0" → navigated to /legal/terms
- interaction: click "Privacy Policy
v1.0" → navigated to /legal/privacy
- interaction: click "Cookie Policy
v1.0" → navigated to /legal/cookies
- interaction: click "Copyright Policy
v1.0" → navigated to /legal/copyright
- interaction: click "Acceptable Use
v1.0" → navigated to /legal/acceptable-use

## phone /legal/acceptable-use
- rendered: 5537 chars, 0 images, 29 buttons, 0 inputs
- **horizontal overflow**
- interaction: click "Back" → navigated to /legal
- interaction: click "Terms of Service
v1.0" → navigated to /legal/terms
- interaction: click "Community Guidelines
v1.0" → navigated to /legal/community-guidelines
- interaction: click "Cookie Policy
v1.0" → navigated to /legal/cookies
- interaction: click "Copyright Policy
v1.0" → navigated to /legal/copyright

## phone /legal/cookies
- rendered: 6739 chars, 0 images, 35 buttons, 0 inputs
- **horizontal overflow**
- interaction: click "Back" → navigated to /legal
- interaction: click "Terms of Service
v1.0" → navigated to /legal/terms
- interaction: click "Privacy Policy
v1.0" → navigated to /legal/privacy
- interaction: click "Community Guidelines
v1.0" → navigated to /legal/community-guidelines
- interaction: click "Copyright Policy
v1.0" → navigated to /legal/copyright
- interaction: click "Acceptable Use
v1.0" → navigated to /legal/acceptable-use

## phone /legal/copyright
- rendered: 6041 chars, 0 images, 29 buttons, 0 inputs
- **horizontal overflow**
- interaction: click "Back" → navigated to /legal
- interaction: click "Terms of Service
v1.0" → navigated to /legal/terms
- interaction: click "Community Guidelines
v1.0" → navigated to /legal/community-guidelines
- interaction: click "Cookie Policy
v1.0" → navigated to /legal/cookies
- interaction: click "Acceptable Use
v1.0" → navigated to /legal/acceptable-use

## phone /invite/demo-code
- rendered: 213 chars, 3 images, 7 buttons, 0 inputs
- network: `404 /api/referral/click`
- network: `404 /api/referral/validate/DEMO-CODE`

## laptop /login
- ended at /dashboard
- rendered: 447 chars, 5 images, 12 buttons, 2 inputs
- interaction: click "What's on your mind, QA Tester?" → navigated to /dashboard
- interaction: click "Feeling" → navigated to /dashboard
- interaction: click "Verify" → navigated to /verify-email
- interaction: click "Dismiss" → navigated to /dashboard
- interaction: click "Verify your email

Confirms it is you, a" → navigated to /verify-email
- interaction: click "Add a profile photo

So classmates and s" → navigated to /dashboard
- interaction: click "Write a short bio

One line about you he" → navigated to /dashboard

## laptop /signup
- ended at /dashboard
- rendered: 1878 chars, 34 images, 53 buttons, 2 inputs
- interaction: click "What's on your mind, QA Tester?" → navigated to /dashboard
- interaction: click "Feeling" → navigated to /dashboard
- interaction: click "Verify" → navigated to /verify-email
- interaction: click "Dismiss" → navigated to /dashboard
- interaction: click "Verify your email

Confirms it is you, a" → navigated to /verify-email
- interaction: click "Add a profile photo

So classmates and s" → navigated to /dashboard
- interaction: click "Write a short bio

One line about you he" → navigated to /dashboard
- interaction: click "· Follow" → navigated to /dashboard

## laptop /reset-password
- rendered: 409 chars, 0 images, 5 buttons, 8 inputs
- interaction: click "Back" → navigated to /forgot-password

## laptop /recovery
- rendered: 280 chars, 0 images, 6 buttons, 1 inputs
- interaction: click "Return to Sparkle Sign In →" → navigated to /dashboard

## laptop /onboarding/about
- rendered: 3035 chars, 0 images, 9 buttons, 0 inputs
- interaction: click "Get started ✦" → navigated to /dashboard
- interaction: click "Start Campus Setup
→" → navigated to /dashboard
- interaction: click "Campus" → navigated to /dashboard
- interaction: click "Get Started with Sparkle ✦" → navigated to /dashboard

## laptop /onboarding/sheets
- rendered: 3006 chars, 0 images, 9 buttons, 0 inputs
- interaction: click "Get started ✦" → navigated to /dashboard
- interaction: click "Start Campus Setup
→" → navigated to /dashboard
- interaction: click "Campus" → navigated to /dashboard
- interaction: click "Get Started with Sparkle ✦" → navigated to /dashboard

## laptop /onboarding/sheet
- rendered: 3055 chars, 0 images, 9 buttons, 0 inputs
- interaction: click "Get started ✦" → navigated to /dashboard
- interaction: click "Start Campus Setup
→" → navigated to /dashboard
- interaction: click "Campus" → navigated to /dashboard
- interaction: click "Get Started with Sparkle ✦" → navigated to /dashboard

## laptop /onboarding-sheet
- rendered: 3035 chars, 0 images, 9 buttons, 0 inputs
- interaction: click "Get started ✦" → navigated to /dashboard
- interaction: click "Start Campus Setup
→" → navigated to /dashboard
- interaction: click "Campus" → navigated to /dashboard
- interaction: click "Get Started with Sparkle ✦" → navigated to /dashboard

## laptop /legal
- rendered: 1545 chars, 0 images, 2 buttons, 1 inputs
- interaction: click "Back" → navigated to /about

## laptop /learn-more
- rendered: 502 chars, 3 images, 6 buttons, 0 inputs
- interaction: click "BACK TO STREAMS" → navigated to /streams

## laptop /help
- rendered: 1152 chars, 3 images, 27 buttons, 1 inputs
- interaction: click "Back" → navigated to /dashboard

## laptop /invite
- rendered: 1092 chars, 6 images, 14 buttons, 0 inputs
- interaction: click "Notifications" → navigated to /notifications

## laptop /dashboard
- rendered: 1875 chars, 34 images, 53 buttons, 2 inputs
- interaction: click "Verify" → navigated to /verify-email
- interaction: click "Verify your email

Confirms it is you, a" → navigated to /verify-email

## laptop /moments
- rendered: 1409 chars, 27 images, 112 buttons, 1 inputs
- network: `net::ERR_FAILED https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media/reel/2026/11/0f4a5b04-00e8-4c9d-a287-2ab9f7e71b7f.mp`
- network: `net::ERR_FAILED https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media/reel/2026/11/bb2b44d1-0bc7-4599-be95-dfebb0487dad.mp`
- network: `net::ERR_FAILED https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media/reel/2026/11/f147751e-a1bc-4c44-88e5-d72feed95a64.mp`
- network: `net::ERR_FAILED https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media/reel/2026/11/f4ae8ddc-8f6c-4200-957e-bc2ab437beab.mp`
- network: `net::ERR_FAILED https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media/reel/2026/11/d01c7b6a-ec23-466c-948a-e1b09cb1211e.mp`
- network: `net::ERR_FAILED https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media/reel/2026/11/e280574f-8509-4597-ac0f-2f6aafa75ffa.mp`
- network: `net::ERR_FAILED https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media/reel/2026/11/a5d998a5-ef47-45be-b1a4-38a2071d3314.mp`
- network: `net::ERR_FAILED https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media/reel/2026/11/c2ac9e31-d33e-4724-a8f0-bd40ab3e4dcb.mp`
- interaction: click "Moment Studio" → navigated to /moments/studio
- interaction: click "0" → +0 console, +0 exceptions, +4 failed
- interaction: click "0" → navigated to /moments/2dbeeb72-27dc-47da-a705-56fd51f6456e
- interaction: click "Save" → +0 console, +0 exceptions, +3 failed
- interaction: click "Save" → navigated to /moments/2dbeeb72-27dc-47da-a705-56fd51f6456e
- interaction: click "Follow" → +0 console, +0 exceptions, +2 failed
- interaction: click "Search" → +0 console, +0 exceptions, +1 failed
- interaction: click "34" → +0 console, +0 exceptions, +3 failed

## laptop /moments/studio
- rendered: 312 chars, 0 images, 3 buttons, 0 inputs
- interaction: click "Go Live" → navigated to /streams

## laptop /moments/drafts
- rendered: 246 chars, 0 images, 2 buttons, 0 inputs
- interaction: click "Create a reel" → navigated to /moments/create

## laptop /moments/create
- rendered: 580 chars, 10 images, 39 buttons, 0 inputs
- interaction: click "Close" → navigated to /dashboard

## laptop /search
- rendered: 517 chars, 9 images, 10 buttons, 1 inputs
- interaction: click "FULL HISTORY" → navigated to /search/history

## laptop /search/history
- rendered: 165 chars, 3 images, 4 buttons, 0 inputs
- interaction: click "START SEARCHING" → navigated to /search

## laptop /settings/permissions
- rendered: 875 chars, 3 images, 9 buttons, 0 inputs
- interaction: click "Back to Settings" → navigated to /settings

## laptop /settings/security
- rendered: 3331 chars, 3 images, 33 buttons, 0 inputs
- interaction: click "Back to settings" → navigated to /settings

## laptop /settings/accounts
- rendered: 490 chars, 4 images, 10 buttons, 0 inputs
- interaction: click "Add account

Sign in with another Sparkl" → navigated to /dashboard
- interaction: click "Password and 2FA

Change password, saved" → navigated to /settings/security
- interaction: click "Devices

Where you are logged in" → navigated to /settings/security
- interaction: click "Recovery codes

Generate or reset recove" → navigated to /settings/change-password
- interaction: click "Personal details

Name, bio, campus and " → navigated to /settings
- interaction: click "Messages settings

Chat themes and notif" → navigated to /messages/settings
- interaction: click "Sign out of this account" → navigated to /dashboard

## laptop /messages/settings
- rendered: 2847 chars, 0 images, 62 buttons, 0 inputs
- interaction: click "Back to messages" → navigated to /messages

## laptop /groups
- rendered: 1801 chars, 79 images, 7 buttons, 1 inputs
- interaction: click "Go to Dashboard" → navigated to /dashboard
- interaction: click "Create Circle" → navigated to /groups/create

## laptop /groups/create
- rendered: 543 chars, 2 images, 3 buttons, 2 inputs
- interaction: click "Back to Circles" → navigated to /groups

## laptop /confessions
- rendered: 1789 chars, 6 images, 88 buttons, 0 inputs
- interaction: click "View" → navigated to /confessions/9f091fd3-f0b6-462c-b0c0-af90b78abf63

## laptop /marketplace/order
- ended at /marketplace
- rendered: 711 chars, 24 images, 13 buttons, 0 inputs
- interaction: click "Categories" → navigated to /marketplace
- interaction: click "Search" → navigated to /marketplace
- interaction: click "Using estimated location
Kenya · 15 km" → navigated to /marketplace
- interaction: click "Previous Image" → navigated to /marketplace
- interaction: click "Next Image" → navigated to /marketplace
- interaction: click "Go to slide 1" → navigated to /marketplace
- interaction: click "Go to slide 2" → navigated to /marketplace
- interaction: click "Go to slide 3" → navigated to /marketplace

## laptop /marketplace/my-shop
- rendered: 271 chars, 4 images, 9 buttons, 0 inputs
- interaction: click "Edit Profile" → navigated to /settings

## laptop /marketplace/my-listings
- rendered: 139 chars, 3 images, 4 buttons, 0 inputs
- interaction: click "Create First Listing" → navigated to /marketplace/sell

## laptop /marketplace/orders
- rendered: 125 chars, 3 images, 4 buttons, 0 inputs
- interaction: click "Start Shopping" → navigated to /marketplace

## laptop /wishlist
- rendered: 184 chars, 3 images, 7 buttons, 0 inputs
- interaction: click "Start Exploring" → navigated to /marketplace

## laptop /skill-market
- rendered: 1349 chars, 13 images, 24 buttons, 1 inputs
- interaction: click "Skill Hub" → navigated to /skill-market/hub

## laptop /ai
- rendered: 81 chars, 0 images, 3 buttons, 1 inputs
- interaction: click "Search Sparkle" → navigated to /ai/search
- interaction: click "Friend Discovery" → navigated to /ai/friend

## laptop /ai/search
- rendered: 73 chars, 0 images, 1 buttons, 0 inputs
- interaction: click "Back" → navigated to /ai

## laptop /ai/friend
- rendered: 80 chars, 0 images, 1 buttons, 0 inputs
- interaction: click "Back" → navigated to /ai

## laptop /hub
- rendered: 722 chars, 3 images, 49 buttons, 0 inputs
- interaction: click "Post" → navigated to /marketplace/sparkly

## laptop /developer
- rendered: 1142 chars, 3 images, 10 buttons, 0 inputs
- interaction: click "BACK TO SETTINGS" → navigated to /settings

## laptop /lost-found
- rendered: 2409 chars, 25 images, 41 buttons, 1 inputs
- network: `404 /uploads/sparkle_uploads/media-1773072154861`
- network: `404 /uploads/sparkle_uploads/media-1773072152574`
- network: `404 /uploads/sparkle_uploads/media-1772015603121`
- network: `404 /uploads/sparkle_uploads/media-1770967455228`
- network: `404 /uploads/sparkle_uploads/media-1770812069206`
- network: `404 /uploads/sparkle_uploads/media-1770812066668`

## laptop /ads
- rendered: 696 chars, 3 images, 8 buttons, 0 inputs
- interaction: click "Add funds" → navigated to /professional-dashboard

## laptop /analytics
- rendered: 714 chars, 3 images, 8 buttons, 0 inputs
- interaction: click "Get verified" → navigated to /verified

## laptop /admin/login
- rendered: 195 chars, 3 images, 6 buttons, 0 inputs
- network: `403 /api/admin/credentials/status`

## laptop /stories/220c56a4-c1db-4b0c-9b53-5455efc35f95
- ended at /dashboard
- rendered: 1725 chars, 34 images, 53 buttons, 2 inputs
- network: `404 /api/stories/single/220c56a4-c1db-4b0c-9b53-5455efc35f95`
- interaction: click "What's on your mind, QA Tester?" → navigated to /dashboard
- interaction: click "Add a profile photo

So classmates and s" → +0 console, +0 exceptions, +1 failed
- interaction: click "Add a profile photo

So classmates and s" → navigated to /dashboard
- interaction: click "Write a short bio

One line about you he" → +0 console, +0 exceptions, +1 failed
- interaction: click "Write a short bio

One line about you he" → navigated to /dashboard
- interaction: click "SEE ALL" → +0 console, +0 exceptions, +1 failed
- interaction: click "SEE ALL" → navigated to /connect
- interaction: click "FOLLOW" → +0 console, +0 exceptions, +1 failed

## laptop /groups/3bf38af7-4bce-4806-af52-16566d314a72
- rendered: 67 chars, 3 images, 3 buttons, 0 inputs
- network: `403 /api/groups/3bf38af7-4bce-4806-af52-16566d314a72/posts`
- interaction: click "Go back" → navigated to /groups

## laptop /groups/3bf38af7-4bce-4806-af52-16566d314a72/settings
- ended at /groups/3bf38af7-4bce-4806-af52-16566d314a72
- rendered: 67 chars, 3 images, 3 buttons, 0 inputs
- network: `403 /api/groups/3bf38af7-4bce-4806-af52-16566d314a72/requests`
- network: `403 /api/groups/3bf38af7-4bce-4806-af52-16566d314a72/posts`
- interaction: click "Go back" → navigated to /groups

## laptop /marketplace/listings/32de2314-195d-40ca-b92a-aca7336f27a4
- rendered: 750 chars, 14 images, 19 buttons, 1 inputs
- network: `500 /api/marketplace/listings/32de2314-195d-40ca-b92a-aca7336f27a4/contact`
- interaction: click "Follow" → +0 console, +0 exceptions, +1 failed
- interaction: click "JOIN" → navigated to /groups/68a340b6-f4d5-438a-b970-24fbf4dc9b22

## laptop /marketplace/seller/cfa964ed-d0a2-488d-9c7c-e93931f3f348
- rendered: 226 chars, 5 images, 10 buttons, 0 inputs
- network: `500 /api/marketplace/listings/32de2314-195d-40ca-b92a-aca7336f27a4/contact`
- interaction: click "Alert" → +0 console, +0 exceptions, +1 failed
- interaction: click "Alert" → navigated to /marketplace/inbox

## laptop /legal/terms
- rendered: 75466 chars, 0 images, 222 buttons, 0 inputs
- interaction: click "Back" → navigated to /legal

## laptop /legal/privacy
- rendered: 24372 chars, 0 images, 70 buttons, 0 inputs
- interaction: click "Back" → navigated to /legal

## laptop /legal/community-guidelines
- rendered: 55462 chars, 0 images, 65 buttons, 0 inputs
- interaction: click "Back" → navigated to /legal

## laptop /legal/acceptable-use
- rendered: 5886 chars, 0 images, 29 buttons, 0 inputs
- interaction: click "Back" → navigated to /legal

## laptop /legal/cookies
- rendered: 7128 chars, 0 images, 35 buttons, 0 inputs
- interaction: click "Back" → navigated to /legal

## laptop /legal/copyright
- rendered: 6410 chars, 0 images, 29 buttons, 0 inputs
- interaction: click "Back" → navigated to /legal

## laptop /help/article/profile-setup
- rendered: 141 chars, 3 images, 6 buttons, 0 inputs
- interaction: click "Back to Help Centre" → navigated to /help

## laptop /help/article/community-guidelines
- rendered: 141 chars, 3 images, 6 buttons, 0 inputs
- interaction: click "Back to Help Centre" → navigated to /help

## laptop /help/article/create-post
- rendered: 141 chars, 2 images, 5 buttons, 0 inputs
- interaction: click "Back to Help Centre" → navigated to /help

## laptop /invite/demo-code
- rendered: 239 chars, 3 images, 7 buttons, 0 inputs
- network: `404 /api/referral/click`
- network: `404 /api/referral/validate/DEMO-CODE`
- interaction: click "Join Sparkle Directly" → navigated to /dashboard
- interaction: click "Already have an account? Log In" → +0 console, +0 exceptions, +4 failed
- interaction: click "Already have an account? Log In" → navigated to /dashboard
