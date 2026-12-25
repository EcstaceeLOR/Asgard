# On-chain evidence

Every payment, approval and upgrade Asgard has made, with links to a public Stellar explorer.

Everything below is test USDC on Stellar Testnet, on 25 December 2026.

## Current contract

- The manager [unlocked 1,500 USDC of Project Alpha's backup amount](https://stellar.expert/explorer/testnet/tx/ec1016fdf376760d463953b92cbc927aed43aed85792d3a3c09d1c1bb6f3c69a), then [locked it again](https://stellar.expert/explorer/testnet/tx/9a268f2e1187394fa860ee516f6c1e6c670baf37cde6a498f87d68f0af068e56).
- The manager signed the agent's limits for [Project Alpha](https://stellar.expert/explorer/testnet/tx/8df4459c146da69e07f48c7803d83179b99b1d18d945e1e51414aa05b6b60e19) and [Project Beta](https://stellar.expert/explorer/testnet/tx/792f9c3f290bcee2161ce76714565b615c06b153352f00ab0392ffde026016e8): up to 500 USDC per payment and 7,000 in total for each.
- From one written instruction, the agent paid [200 USDC to Pixel Hub from Project Alpha](https://stellar.expert/explorer/testnet/tx/ddc1f29eb2a8241c75a02b8bd0f3881c4b237c949ccff4dfdfca11d62687138a) and [50 USDC to Dev Freelance from Project Beta](https://stellar.expert/explorer/testnet/tx/fb7f684e4d03a53048dd9e427c5dd1dafb914d9c354b8735d20e9bca88f71471).
- The agent also paid [15 USDC to Pixel Hub from Project Alpha](https://stellar.expert/explorer/testnet/tx/dd8b35885cc17d8b130093cc5f745fc78739ff3257d649e63772c6ff1eb3c432) and [5 USDC to Dev Freelance from Project Beta](https://stellar.expert/explorer/testnet/tx/5a3b4c5b49cd647b33bbe17bc88341d743560b9ad31bfa34f75bb3825e6035a3).
- [539 test USDC arrived from outside](https://stellar.expert/explorer/testnet/tx/b28d9e04fcaf96b19dc820a5aec4c8298494bfd18a2e765d7837aca693d78af2). It first covered 39 USDC the budgets were short after the move described below. The other 500 is unallocated money for new budgets.

## Earlier payments

Made in the live app from [the previous contract](https://stellar.expert/explorer/testnet/contract/CAMWGQVJHKFETDF77JL4MP3L2H7MPDCPF6OLK2JAVHTT4NA4Y2T277TP):

| USDC | Budget | Paid to | Payment | Who allowed it |
| ---: | --- | --- | --- | --- |
| 2 | Project Alpha | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/4b698eb4bf5ffc9d5f0b557c1913052b49d632ca0670a85de94446ec4b11269e) | [Manager approved with their wallet](https://stellar.expert/explorer/testnet/tx/3beebbf630af7df3f2659aa4a595f6a0faa07976aa6b908c10d548a01c0e4525) |
| 2 | Project Alpha | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/28f3a8a03450a8ce9e7bbc155ff3634f58d9a1fc7d03c2bd3f051114d89b0b1f) | [Manager approved with their wallet](https://stellar.expert/explorer/testnet/tx/4315ff3fec9732238906343745a468559154c9ba0023b82047f923d40e257ca1) |
| 2 | Project Alpha | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/3c44b6fe12e2719fae401c4bf73f8fb85bae1ff7e845aec03e3d67df2748e85d) | [Manager approved with their wallet](https://stellar.expert/explorer/testnet/tx/d56b03e25569582ee042f7c909b086fbad9cda7fde804ecbb6b546bb3eab0391) |
| 6 | Project Alpha | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/2e6c615961b7ea07aa8f940771af38bf2baddcc3e9e744c751de3e2a1c5fca40) | [Manager approved with their wallet](https://stellar.expert/explorer/testnet/tx/29d345cf522261615ea3b3e832084926321b399db3268e55a77787aae4552899) |
| 6 | Project Beta | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/310723a97db2dc4d42f2c59b9fd2408ed16804f39c3a4fb175e7d768efbbf1ca) | [Manager approved with their wallet](https://stellar.expert/explorer/testnet/tx/89e1448acecb1b0fcdd60133ae934b3b56df73dce3560e4e34dfc6abf14c3541) |
| 3 | Project Beta | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/c3b9e509b1d5055211a41a1c75dfe89e5d90aa4680157b4aa2eb4d26c5e69bc9) | Agent, within a limit the manager signed |
| 3 | Project Beta | Dev Freelance | [view](https://stellar.expert/explorer/testnet/tx/23130d1ec23503cb71e3f6359c0339554f9491c96b2d99d002d9e08f53f572c9) | Agent, within a limit the manager signed |
| 4 | Project Beta | Pixel Hub | [view](https://stellar.expert/explorer/testnet/tx/4c51a4b47848a7fccfc0521e26510e14508eb94af0e228e9b1e057d6923db2bc) | Agent, within a limit the manager signed |
| 10 | Project Alpha | Cloud Stack | [view](https://stellar.expert/explorer/testnet/tx/a9bc2308c202d2bd043cb28569665d52ab9bab58b7c96e491f4a3f9fe4972587) | Agent, within a limit the manager signed |
| 1 | Project Beta | Pixel Hub | [view](https://stellar.expert/explorer/testnet/tx/0e3bd8728d18be632cb2d739d8e2f0a7e78febf2785060acabbfb6dab32548be) | Agent, within a limit the manager signed |

One earlier payment, [1 USDC from Project Alpha](https://stellar.expert/explorer/testnet/tx/a4a778cb6fcdbca2deb08c8e7dafc2d383b8c39aadda58db320284769a8d207b), was approved by the server's key, before approvals needed the manager's wallet.

## Moving the funds to the current contract

The upgraded contract needed a new address, so all 46,961 USDC left in the previous contract (47,000 less the 39 paid above) was moved:

1. [The manager approved the move with their wallet](https://stellar.expert/explorer/testnet/tx/fd55f483da697e83321ad803011c01bef3275d2995d03b44993fcb696e105521)
2. [46,961 USDC left the previous contract](https://stellar.expert/explorer/testnet/tx/575f23b68146eb74984fc38b4599717edc3ec8474601e20b2f20db406458a865) for the server wallet
3. [46,961 USDC went into the current contract](https://stellar.expert/explorer/testnet/tx/82533243eeb22a35d9f4519f95e204ec1814eca334cdd37cc2c696ca183c3574)

This was moving our own test funds, not a customer payment. The current contract can be upgraded in place, so it should not be needed again.

## Upgrades signed by the manager

On December 25, 2026 the manager's wallet signed [the upgrade that lets them add and remove budgets and payees](https://stellar.expert/explorer/testnet/tx/f46f1258f8989d25a1dceb71fc16b332b17a76c43a25f89fde84eaa2a90562bb), then [the one that stops budgets taking money from each other](https://stellar.expert/explorer/testnet/tx/51107178ab361a74fb40a7d52bdffd65b2cb0d6dbb508e9843b981089764d48d). The budgets and funds stayed in place.

## Test run on a separate contract

Made through the Asgard API on Stellar Testnet, on [a test copy of the contract](https://stellar.expert/explorer/testnet/contract/CC4YQGNZUNBJM5AA2QLX5LYZJXZW65VFZJJKHII5VLPQQN37XK4JE6EH) that ran the code from before those two upgrades:

- [A payment approved by the manager's wallet](https://stellar.expert/explorer/testnet/tx/e5dcb7865cebe61958964a09644349a1ed0aab25fa2fa861248815288c7eb8d5), and [the payment being sent](https://stellar.expert/explorer/testnet/tx/e786f9a2c838d2635f2bac1287d8ee41f7a254babfb96ab73c68a8b945220426)
- [The manager signing a spending limit for the agent](https://stellar.expert/explorer/testnet/tx/77e667a6a796702f0310edcf9ede47b19eb652fdfb399e8c2873a2d1de9faefd), and [the agent paying within it](https://stellar.expert/explorer/testnet/tx/2efdf72e95fc54ac2a85961267ae86693049384a226dce661a17ecf19cea2b6c)
- [The manager unlocking part of a budget's backup amount](https://stellar.expert/explorer/testnet/tx/75a0fbd2b219ae1426d478d28dc1c9a3249534c37226caf9b1f08ee02a4b3acd)

## Automatic deployment check

Each run of the [deployment check](https://github.com/EcstaceeLOR/Asgard/actions/workflows/deployment.yml) deploys a new contract with throwaway wallets and makes real test payments. The run for [`v1.0.0`](https://github.com/EcstaceeLOR/Asgard/actions/runs/51824276664) made [this agent payment](https://stellar.expert/explorer/testnet/tx/7429662305df5cfa35d3c4ef84e98304fe42daab302194970e7aea23244d9fe0) and [this approved payment](https://stellar.expert/explorer/testnet/tx/ba9be8d37272765bc6c34ebae46995cf53e5849b98b979d333abef40028a780e).
