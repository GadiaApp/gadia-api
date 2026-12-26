# Towns

`towns.tsv` gives the name of a French town from its INSEE code. It finds the birth place of a pupil in the files of SIECLE, without asking any other service.

- Source: [@etalab/decoupage-administratif](https://github.com/etalab/decoupage-administratif) 6.1.0, made from the "Code officiel géographique" of INSEE.
- Licence of the data: [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/).
- To update it: `node scripts/towns.mjs <communes.json of the package>`.
